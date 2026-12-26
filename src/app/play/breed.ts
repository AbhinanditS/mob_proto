// Sketches as creatures: the first litter comes from the images someone likes,
// every next one from the sketches they pick. Genes are crossed and changed a
// little; how much is up to them.

import * as idb from "../idb";
import { store } from "../store";
import { clamp, lerp, uid } from "../types";
import { hash } from "./field";
import { GENES, isPhoto, random, RULES, type GeneKey, type Rule, type Sketch } from "./sketch";
import { play } from "./state";

const NEAR: Record<Rule, Rule[]> = {
  lines: ["rings", "flow", "dots"], dots: ["tiles", "words", "lines"], tiles: ["dots", "paper", "shards"], rings: ["lines", "discs", "flow"], flow: ["lines", "paper", "rings"],
  words: ["dots", "tiles", "lines"], paper: ["tiles", "flow", "shards"], weave: ["joiner", "discs", "shards"], discs: ["weave", "rings", "joiner"], joiner: ["weave", "shards", "discs"], shards: ["joiner", "tiles", "weave"],
};

// An image, or one part of it: "id" or "id@x,y,r".
export const spot = (ref: string, x: number, y: number, r: number) => `${ref}@${x.toFixed(3)},${y.toFixed(3)},${r.toFixed(3)}`;
export function partOf(key: string): { ref: string; at: [number, number, number] | null } {
  const k = key.lastIndexOf("@");
  if (k < 0) return { ref: key, at: null };
  const [x, y, r = 0.15] = key.slice(k + 1).split(",").map(Number);
  return { ref: key.slice(0, k), at: [x, y, r] };
}

export function firstLitter(pool: string[], count: number, seed: number): Sketch[] {
  const r = random(seed);
  // Colours come more often from the images that have some.
  const colourful = (k: string) => play.placeOf(partOf(k).ref)[2];
  const vivid = [...pool].sort((a, b) => colourful(b) - colourful(a)).slice(0, Math.ceil(pool.length / 2));
  const rules = [...RULES].sort((a, b) => hash(a, seed * 1e6) - hash(b, seed * 1e6));
  return Array.from({ length: count }, (_, i) => {
    const rule = rules[i % rules.length];
    const form = pool[i % pool.length];
    const other = pool.length > 1 ? pool[(i + 1 + Math.floor(r() * (pool.length - 1))) % pool.length] : form;
    const { ref, at } = partOf(form);
    const [full, light, colour, , straight] = play.placeOf(ref);
    const clear = store.lib.lookOf(ref).clarity;
    const near = (v: number, d = 0.2) => clamp(v + (r() - 0.5) * 2 * d);
    const n: Record<GeneKey, number> = {
      grain: near(isPhoto(rule) ? 0.4 : lerp(0.72, 0.5, full), 0.25),
      angle: straight > 0.55 ? [0, 0.25, 0.5, 0.75][Math.floor(r() * 4)] : r(),
      weight: near(0.55), wave: near(0.75 - straight * 0.6, 0.25), order: near(0.35 + straight * 0.5, 0.25), round: near(1 - straight * 0.8, 0.25),
      ground: r() < 0.14 ? 0.93 : near(light > 0.42 ? 0.3 : 0.74, 0.1), cutout: near(clear > 0.6 ? 0.7 : 0.2, 0.2), zoom: at ? near(0.75, 0.2) : near(clear > 0.5 ? 0.55 : 0.2, 0.25),
      x: near(0.5, 0.3), y: near(0.5, 0.3), shift: r(), accent: near(0.25 + colour * 0.45, 0.3),
    };
    return { id: uid("k"), rule, form, other, tint: r() < 0.7 ? vivid[Math.floor(r() * vivid.length)] : r() < 0.5 ? form : other, n, seed: r(), parents: [] };
  });
}

// `far` 0..1: from nearly the same to another kind of sketch.
export function litter(parents: Sketch[], pool: string[], count: number, far: number, seed: number): Sketch[] {
  const r = random(seed);
  const bell = () => (r() + r() + r() - 1.5) / 1.5;
  const any = () => pool[Math.floor(r() * pool.length)];
  return Array.from({ length: count }, (_, i) => {
    const a = parents[i % parents.length];
    const b = parents.length > 1 ? parents[(i + 1 + Math.floor(r() * (parents.length - 1))) % parents.length] : a;
    const n = { ...a.n };
    for (const k of GENES) {
      const x = r();
      n[k] = x < 0.42 ? a.n[k] : x < 0.84 ? b.n[k] : (a.n[k] + b.n[k]) / 2;
      // Even close to the parents each child must be different to see.
      if (r() < lerp(0.4, 0.8, far)) n[k] = clamp(n[k] + bell() * lerp(0.16, 0.75, far));
    }
    let rule = a !== b && r() < 0.5 ? b.rule : a.rule;
    if (far > 0.15 && r() < far * far * 0.75) rule = NEAR[rule][Math.floor(r() * 3)];
    const from = (k: "form" | "other" | "tint") => (r() < far * 0.45 ? any() : a !== b && r() < 0.5 ? b[k] : a[k]);
    return { id: uid("k"), rule, form: from("form"), other: from("other"), tint: from("tint"), n, seed: r() < 0.5 ? a.seed : r(), parents: [...new Set([a.id, b.id])] };
  });
}

interface Saved {
  litters: Sketch[][];
  picks: string[];
  far: number;
  pool: string[];
}

class Breeding {
  litters: Sketch[][] = [];
  picks: string[] = [];
  far = 0.45;
  large: string | null = null;
  pool: string[] = [];
  count = 6;
  private listeners = new Set<() => void>();
  private rev = 0;
  private loaded = false;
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
    this.timer = setTimeout(() => {
      const { litters, picks, far, pool } = this;
      idb.put("state", "breed", { litters: litters.slice(-24), picks, far, pool } satisfies Saved).catch((err) => console.warn("Sketches not saved:", err));
    }, 500);
  }

  get now(): Sketch[] {
    return this.litters[this.litters.length - 1] ?? [];
  }
  find = (id: string | null) => this.now.find((s) => s.id === id);

  // What someone liked or pointed at. When that changed, breeding starts anew.
  private wanted(): string[] {
    const liked = [...play.likes].sort((a, b) => b[1] - a[1]).map(([r]) => r).slice(0, 8);
    const parts = play.parts.flatMap((p) => p.yes.slice(0, play.parts.length > 2 ? 1 : 3)).map((s) => spot(s.ref, s.x, s.y, s.r));
    return [...parts, ...liked];
  }

  async open(count: number) {
    this.count = count;
    if (!this.loaded) {
      this.loaded = true;
      const s = await idb.get<Saved>("state", "breed").catch(() => undefined);
      const known = (k: string) => store.lib.indexOf(partOf(k).ref) >= 0;
      if (s?.litters.length && s.litters.flat().every((x) => [x.form, x.other, x.tint].every(known) && RULES.includes(x.rule))) Object.assign(this, { litters: s.litters, picks: s.picks, far: s.far, pool: s.pool });
    }
    const want = this.wanted();
    if (this.now.length === 0 || (want.length && want.join() !== this.pool.join())) {
      this.pool = want.length ? want : this.guess();
      this.fresh();
    } else this.emit();
  }

  // Nothing liked yet: what the taste so far points to, or clear shapes.
  private guess(): string[] {
    const items = store.lib.items;
    const aff = store.taste.affinity;
    const on = store.taste.evidence > 0;
    const salt = Math.random() * 1e6;
    return items.map((_, i) => i)
      .sort((a, b) => (on ? (aff[b] ?? 0) - (aff[a] ?? 0) : 0) + (store.lib.lookOf(items[b].id).clarity - store.lib.lookOf(items[a].id).clarity) * 0.4 + (hash(items[a].id, salt) - hash(items[b].id, salt)) * 0.8)
      .slice(0, 5).map((i) => items[i].id);
  }

  // More places on screen than sketches: fill them.
  room(count: number) {
    this.count = count;
    const less = count - this.now.length;
    if (less <= 0 || this.now.length === 0) return;
    this.litters = [...this.litters.slice(0, -1), [...this.now, ...firstLitter(this.pool, count, Math.random()).slice(-less)]];
    this.emit();
  }

  fresh() {
    this.litters = [...this.litters, firstLitter(this.pool, this.count, Math.random())];
    this.picks = [];
    this.emit();
  }

  // The picked ones stay where they are, their children take the other places.
  next() {
    const parents = this.now.filter((s) => this.picks.includes(s.id));
    if (parents.length === 0) return this.fresh();
    const kids = litter(parents, this.pool, this.count - Math.min(parents.length, this.count - 1), this.far, Math.random());
    // The places on screen can be fewer than before: parents come first then.
    const old: (Sketch | undefined)[] = Array.from({ length: this.count }, (_, i) => this.now[i]);
    const lost = parents.filter((p) => !old.includes(p));
    let k = 0;
    const row = old.map((s) => (s && this.picks.includes(s.id) ? s : (lost.shift() ?? kids[k++])));
    this.litters = [...this.litters, row.filter((s) => !!s)];
    this.picks = [];
    for (const p of parents) store.signal("keep", [partOf(p.form).ref]);
    this.emit();
  }
  back() {
    if (this.litters.length < 2) return;
    this.litters = this.litters.slice(0, -1);
    this.picks = [];
    this.large = null;
    this.emit();
  }

  pick(id: string) {
    this.picks = this.picks.includes(id) ? this.picks.filter((p) => p !== id) : [...this.picks, id];
    this.emit();
  }
  // Bend a sketch by hand.
  bend(id: string, n: Partial<Record<GeneKey, number>>) {
    this.litters = [...this.litters.slice(0, -1), this.now.map((s) => (s.id === id ? { ...s, n: { ...s.n, ...n } } : s))];
    this.emit();
  }
}

export const breeding = new Breeding();
