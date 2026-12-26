// What the three ways of playing share: the images someone wants more or less
// of, the details they pointed at, and the place on each quality.

import { dot } from "@/lib/vectors";
import * as idb from "../idb";
import { sameSense, TERMS } from "../lexicon";
import { places, Q } from "../measure";
import { store } from "../store";
import { clamp } from "../types";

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

export interface Detail {
  ref: string;
  x: number; // 0..1 in the image
  y: number;
}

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
  details: Detail[] = [];
  matches = new Map<string, number>(); // ref → how well it has those details, 0..1
  close = 0.75; // Detail: 0 = whole images, 1 = only the part
  seen = new Map<string, number>(); // how often it was on show and passed over
  private placeCache: { key: string; of: Map<string, number[]> } | null = null;
  private listeners = new Set<() => void>();
  private rev = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  snapshot = () => this.rev;
  emit() {
    this.rev++;
    for (const fn of this.listeners) fn();
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(this.save, 500);
  }
  private save = () => {
    const { likes, drops, set, details, close } = this;
    idb.put("state", "play", { likes: [...likes], drops: [...drops], set, details, close }).catch((err) => console.warn("Play not saved:", err));
  };
  async load() {
    try {
      const s = await idb.get<{ likes: [string, number][]; drops: [string, number][]; set: (Fader | null)[]; details: Detail[]; close: number }>("state", "play");
      if (!s || this.likes.size || this.details.length) return;
      const known = ([ref]: [string, number]) => store.lib.indexOf(ref) >= 0;
      this.likes = new Map(s.likes.filter(known));
      this.drops = new Map(s.drops.filter(known));
      if (s.set.length === Q) this.set = s.set;
      this.details = s.details.filter((d) => store.lib.indexOf(d.ref) >= 0);
      this.close = s.close;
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
    this.details = [];
    this.set = this.set.map(() => null);
    this.emit();
  }
  get empty() {
    return this.likes.size + this.drops.size + this.details.length === 0 && this.set.every((f) => !f);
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
    if (this.details.length) v += 2.2 * (this.matches.get(it.id) ?? 0);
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
