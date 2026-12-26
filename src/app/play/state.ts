// What the three ways of playing share: the images someone wants more or less
// of, the details they pointed at, and the place on each quality.

import { dot } from "@/lib/vectors";
import * as idb from "../idb";
import { sameSense, TERMS } from "../lexicon";
import { places, Q } from "../measure";
import { store } from "../store";
import { clamp, uid } from "../types";
import type { Part, Spot } from "./parts";

export type Mode = "field" | "detail" | "breed";
export const MODES: { key: Mode; name: string }[] = [
  { key: "field", name: "Field" },
  { key: "detail", name: "Detail" },
  { key: "breed", name: "Breed" },
];

export interface Fader {
  at: number; // middle of the wanted range, 0..1
  half: number; // half its length; 0.5 or more means that all of it is fine
}
export const OPEN: Fader = { at: 0.5, half: 0.5 };
export const MAX_PARTS = 8;


const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

// The range that the picks take up on one quality. Few picks leave it wide;
// picks that agree make it short. A long range is also an answer: this quality
// does not matter to the person.
export function rangeOf(xs: number[], weights: number[]): Fader {
  const n = weights.reduce((a, b) => a + b, 0);
  if (n <= 0) return OPEN;
  const m = xs.reduce((s, x, i) => s + x * weights[i], 0) / n;
  const v = xs.reduce((s, x, i) => s + weights[i] * (x - m) ** 2, 0);
  const prior = 1.6; // worth this many picks of "anything goes"
  const sd = Math.sqrt((prior * 0.36 ** 2 + v) / (prior + n));
  const half = Math.min(0.5, 1.35 * sd);
  return { at: clamp(m, half, 1 - half), half };
}

class PlayState {
  likes = new Map<string, number>(); // ref → how much, 0..3
  drops = new Map<string, number>();
  set: (Fader | null)[] = Array.from({ length: Q }, () => null); // moved by hand
  parts: Part[] = []; // the kept details, and the one that is being looked at
  active: string | null = null; // the part on show in Detail
  look: "wall" | "part" | "both" | "between" = "wall"; // what Detail shows
  lens = 0.13; // size of what is pointed at, as a share of the image height
  about = new Map<string, { name: string; count: number }>(); // what the search says about each part
  matches = new Map<string, number>(); // ref → how well it has those details, 0..1
  close = 0.8; // Detail: 0 = whole images, 1 = only the part
  seen = new Map<string, number>(); // how often it was on show and passed over
  private placeCache: { key: string; of: Map<string, number[]> } | null = null;
  private listeners = new Set<() => void>();
  private rev = 0;
  doc = 0; // counts changes that the ways of playing must follow
  private timer: ReturnType<typeof setTimeout> | null = null;

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  snapshot = () => this.rev;
  private call() {
    this.rev++;
    for (const fn of this.listeners) fn();
  }
  emit() {
    this.doc++;
    this.call();
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(this.save, 500);
  }
  private save = () => {
    const { likes, drops, set, parts, active, look, lens, close } = this;
    idb.put("state", "play", { likes: [...likes], drops: [...drops], set, parts, active, look, lens, close }).catch((err) => console.warn("Play not saved:", err));
  };
  async load() {
    try {
      const s = await idb.get<{ likes: [string, number][]; drops: [string, number][]; set: (Fader | null)[]; close: number; lens?: number; parts?: Part[]; active?: string | null; look?: PlayState["look"]; details?: { ref: string; x: number; y: number }[] }>("state", "play");
      if (!s || this.likes.size || this.parts.length) return;
      const known = ([ref]: [string, number]) => store.lib.indexOf(ref) >= 0;
      this.likes = new Map(s.likes.filter(known));
      this.drops = new Map(s.drops.filter(known));
      if (s.set.length === Q) this.set = s.set;
      const here = (q: { ref: string }) => store.lib.indexOf(q.ref) >= 0;
      // Before, a detail was one point.
      const old = (s.details ?? []).map((d): Part => ({ id: uid("q"), name: "", yes: [{ ...d, r: 0.13 }], no: [] }));
      this.parts = (s.parts ?? old).map((p) => ({ ...p, kept: p.kept ?? true, yes: p.yes.filter(here), no: p.no.filter(here) })).filter((p) => p.yes.length && p.kept);
      this.close = s.close;
      this.lens = s.lens ?? this.lens;
      this.emit();
    } catch (err) {
      console.warn("Play not restored:", err);
    }
  }

  // Start from these images. Anything played before is put away.
  start(refs: string[]) {
    this.clear();
    for (const r of refs) if (store.lib.indexOf(r) >= 0) this.likes.set(r, 1);
    this.emit();
  }
  clear() {
    this.likes.clear();
    this.drops.clear();
    this.seen.clear();
    this.parts = [];
    this.active = null;
    this.look = "wall";
    this.set = this.set.map(() => null);
    this.emit();
  }
  get empty() {
    return this.likes.size + this.drops.size + this.parts.length === 0 && this.set.every((f) => !f);
  }

  // ---- parts ----------------------------------------------------------------

  get part(): Part | undefined {
    return this.parts.find((p) => p.id === this.active);
  }
  get kept(): Part[] {
    return this.parts.filter((p) => p.kept);
  }
  // The details that are being combined.
  get mix(): Part[] {
    const on = this.kept.filter((p) => !p.off);
    return on.length > 1 ? on : this.kept;
  }
  // Look at something. It is only kept when someone says so.
  addPart(s: Spot) {
    const p: Part = { id: uid("q"), name: "", yes: [s], no: [] };
    this.parts = [...this.kept.slice(-(MAX_PARTS - 1)), p];
    this.show(p.id);
  }
  keepPart(id: string) {
    this.parts = this.parts.map((p) => (p.id === id ? { ...p, kept: true } : p));
    this.show(null);
  }
  // One step back: what was not kept is let go.
  back() {
    this.parts = this.kept;
    this.show(null);
  }
  changePart(id: string, change: Partial<Part>) {
    this.parts = this.parts.map((p) => (p.id === id ? { ...p, ...change } : p));
    this.emit();
  }
  removePart(id: string) {
    this.parts = this.parts.filter((p) => p.id !== id);
    this.show(null);
  }
  // One part, the wall, or several parts at once.
  show(what: string | null | "both" | "between") {
    this.active = this.parts.some((p) => p.id === what) ? what : null;
    this.look = this.active ? "part" : (what === "both" || what === "between") && this.kept.length > 1 ? what : "wall";
    this.emit();
  }
  together = 0; // how many images have all details
  meet(n: number) {
    if (n === this.together) return;
    this.together = n;
    queueMicrotask(() => this.call());
  }
  // What the search found. It must not start another search.
  tell(about: PlayState["about"]) {
    this.about = about;
    queueMicrotask(() => this.call());
  }

  // ---- qualities ------------------------------------------------------------

  placeOf(ref: string): number[] {
    const key = `${store.lib.measures.size}|${store.lib.items.length - store.lib.unread.size}`;
    if (this.placeCache?.key !== key) {
      const ids = store.lib.items.map((it) => it.id).filter((id) => store.lib.measures.has(id));
      const cols = Array.from({ length: Q }, (_, q) => places(ids.map((id) => (q < Q - 1 ? store.lib.measures.get(id)![q] : store.lib.axesOf(store.lib.indexOf(id))[2]))));
      this.placeCache = { key, of: new Map(ids.map((id, i) => [id, cols.map((c) => c[i])])) };
    }
    return this.placeCache.of.get(ref) ?? Array.from({ length: Q }, () => 0.5);
  }

  fader(q: number): Fader {
    const own = this.set[q];
    if (own) return own;
    const refs = [...this.likes.keys()];
    return rangeOf(refs.map((r) => this.placeOf(r)[q]), refs.map((r) => Math.min(1.5, this.likes.get(r)!)));
  }

  faders = () => Array.from({ length: Q }, (_, q) => this.fader(q));

  // ---- how much an image is wanted ---------------------------------------------

  // About -4..4. Close to something liked, not close to something thrown out,
  // inside the wanted ranges, and not passed over many times.
  score(i: number, faders: Fader[]): number {
    const it = store.lib.items[i];
    let like = 0;
    let most = 0;
    let sum = 0;
    for (const [ref, s] of this.likes) {
      const o = store.lib.get(ref);
      if (!o) continue;
      const k = smooth(0.04, 0.62, dot(it.fused, o.fused)) * Math.min(1, 0.6 + s * 0.4);
      like += k * s;
      sum += s;
      most = Math.max(most, k);
    }
    let v = sum > 0 ? 2.6 * most + 1.6 * (like / sum) : 0;
    for (const [ref, s] of this.drops) {
      const o = store.lib.get(ref);
      if (o) v -= 2.6 * s * smooth(0.1, 0.62, dot(it.fused, o.fused));
    }
    if (this.kept.length) v += 2.2 * (this.matches.get(it.id) ?? 0);
    const p = this.placeOf(it.id);
    for (let q = 0; q < Q; q++) {
      const f = faders[q];
      if (f.half >= 0.499) continue;
      const out = Math.max(0, Math.abs(p[q] - f.at) - f.half);
      // A range set by hand is an order; one read from picks is a hint.
      v -= (this.set[q] ? 5 : 1.6) * Math.min(1, out / (this.set[q] ? 0.12 : 0.3));
    }
    return v - 0.22 * (this.seen.get(it.id) ?? 0);
  }

  // The words that hold for all picks, clearest first.
  traits(n = 3): string[] {
    const refs = [...this.likes.keys()].map((r) => store.lib.indexOf(r)).filter((i) => i >= 0 && !store.lib.unread.has(store.lib.items[i].id));
    if (refs.length < 3) return [];
    const z = refs.map((i) => store.lib.wordsOf(i));
    const t = TERMS.map((_, k) => {
      const m = z.reduce((s, v) => s + v[k], 0) / z.length;
      // In common means in all of them; from six on, one may differ.
      const low = z.map((v) => v[k]).sort((a, b) => a - b)[z.length > 5 ? 1 : 0];
      if (low < 0.35) return -1;
      const sd = Math.sqrt((1.2 + z.reduce((s, v) => s + (v[k] - m) ** 2, 0)) / (1.2 + z.length));
      return m > 0.7 ? (m * Math.sqrt(z.length)) / (sd + 0.3) : -1;
    });
    const out: number[] = [];
    for (const k of TERMS.map((_, i) => i).sort((a, b) => t[b] - t[a])) {
      if (t[k] <= 0 || out.length === n) break;
      if (!out.some((o) => sameSense(o, k) || TERMS[o].facet === TERMS[k].facet)) out.push(k);
    }
    return out.map((k) => TERMS[k].label);
  }
}

export const play = new PlayState();
