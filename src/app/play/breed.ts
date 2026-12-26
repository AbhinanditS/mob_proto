// Sketches as creatures: the first litter comes from the images someone likes,
// every next one from the sketches they pick. Genes are crossed and changed a
// little; how much is up to them.

import * as idb from "../idb";
import { store } from "../store";
import { clamp, lerp, uid } from "../types";
import { hash } from "./field";
import { dot } from "@/lib/vectors";
import { FAMILIES, GENES, genesOf, isPhoto, mixInks, random, RULES, type Genes, type Inks, type Rule, type Sketch } from "./sketch";
import { play } from "./state";

const kin = (r: Rule) => FAMILIES.find((f) => f.rules.includes(r))!.rules.filter((q) => q !== r);

// What stays the same on a page. Shared colours are the default, because they
// make different sketches belong together.
export interface Hold {
  colour: boolean;
  program: boolean;
  image: boolean;
}
export const HOLD: Hold = { colour: true, program: false, image: false };

export interface Palette {
  key: string;
  inks: Inks;
}
const NIGHT: Inks["ink"] = [0.18, 0, 0];
const PAPER: Inks["ink"] = [0.97, 0, 0];
const GREY: Inks["ink"] = [0.62, 0, 0];

// Colours to choose from: of all images together, of each one, and none.
export function palettesOf(pool: string[]): Palette[] {
  const refs = [...new Set(pool.map((k) => partOf(k).ref))];
  const all = refs.map((r) => store.lib.coloursOf(r)).filter((c) => !!c);
  if (!all.length) return [];
  const out: Palette[] = [];
  const add = (key: string, inks: Inks) => {
    // The same colours under another name help nobody.
    const far = (p: Inks) => (["ground", "ink", "accent", "mid"] as const).reduce((s, k) => s + Math.hypot(...p[k].map((v, i) => v - inks[k][i])), 0);
    if (!out.some((p) => far(p.inks) < 0.22)) out.push({ key, inks });
  };
  for (const g of ["light", "dark", "vivid"] as const) add(`all-${g}`, mixInks(all, g));
  for (const [i, c] of all.slice(0, 5).entries()) for (const g of ["light", "dark", "vivid"] as const) add(`${i}-${g}`, mixInks([c], g));
  add("ink", { ground: PAPER, ink: NIGHT, accent: NIGHT, mid: GREY });
  add("chalk", { ground: NIGHT, ink: PAPER, accent: PAPER, mid: GREY });
  return out;
}

// An image, or one part of it: "id" or "id@x,y,r".
export const spot = (ref: string, x: number, y: number, r: number) => `${ref}@${x.toFixed(3)},${y.toFixed(3)},${r.toFixed(3)}`;
export function partOf(key: string): { ref: string; at: [number, number, number] | null } {
  const k = key.lastIndexOf("@");
  if (k < 0) return { ref: key, at: null };
  const [x, y, r = 0.15] = key.slice(k + 1).split(",").map(Number);
  return { ref: key.slice(0, k), at: [x, y, r] };
}

// Programs in an order that changes the family with every step.
function lineup(seed: number): Rule[] {
  const rows = FAMILIES.map((f) => [...f.rules].sort((a, b) => hash(a, seed * 1e6) - hash(b, seed * 1e6)));
  const turn = [0, 3, 2, 1, 0, 3, 2];
  const out: Rule[] = [];
  for (let k = 0; out.length < RULES.length; k++) {
    const next = rows[turn[k % turn.length]].shift() ?? rows.find((r) => r.length)?.shift();
    if (next) out.push(next);
  }
  return out;
}

export function firstLitter(pool: string[], count: number, seed: number, hold: Hold = HOLD): Sketch[] {
  const r = random(seed);
  // Colours come more often from the images that have some.
  const colourful = (k: string) => play.placeOf(partOf(k).ref)[2];
  const vivid = [...pool].sort((a, b) => colourful(b) - colourful(a)).slice(0, Math.ceil(pool.length / 2));
  const rules = lineup(seed);
  const palettes = palettesOf(pool);
  const light = pool.reduce((s, k) => s + play.placeOf(partOf(k).ref)[1], 0) / pool.length;
  const shared = palettes.find((p) => p.key === (light > 0.42 ? "all-light" : "all-dark")) ?? palettes[0];
  const margin = r() < 0.5 ? 0 : 0.55;
  const one = pool[Math.floor(r() * pool.length)];
  const same = rules.find((q) => !isPhoto(q))!;
  return Array.from({ length: count }, (_, i) => {
    const rule = hold.program ? same : rules[i % rules.length];
    const form = hold.image ? one : pool[i % pool.length];
    const other = pool.length > 1 ? pool[(i + 1 + Math.floor(r() * (pool.length - 1))) % pool.length] : form;
    const { ref, at } = partOf(form);
    const [full, , colour, , straight] = play.placeOf(ref);
    const clear = store.lib.lookOf(ref).clarity;
    const near = (v: number, d = 0.2) => clamp(v + (r() - 0.5) * 2 * d);
    const n: Genes = {
      grain: near(isPhoto(rule) ? 0.4 : lerp(0.72, 0.5, full), 0.25),
      angle: straight > 0.55 ? [0, 0.25, 0.5, 0.75][Math.floor(r() * 4)] : r(),
      weight: near(0.55), wave: near(0.75 - straight * 0.6, 0.25), order: near(0.35 + straight * 0.5, 0.25), round: near(1 - straight * 0.8, 0.25),
      ground: near(light > 0.42 ? 0.3 : 0.74, 0.1), cutout: near(clear > 0.6 ? 0.7 : 0.2, 0.2), zoom: at ? near(0.75, 0.2) : near(clear > 0.5 ? 0.55 : 0.2, 0.25),
      x: near(0.5, 0.3), y: near(0.5, 0.3), shift: r(), accent: near(0.3 + colour * 0.45, 0.3), margin, tone: hold.colour ? 1 : r() < 0.3 ? 1 : 0,
    };
    const inks = hold.colour ? shared?.inks : palettes.length ? palettes[Math.floor(r() * palettes.length)].inks : undefined;
    return { id: uid("k"), rule, form, other, tint: vivid[Math.floor(r() * vivid.length)], inks, n, seed: r(), parents: [] };
  });
}

// `far` 0..1: from nearly the same to another kind of sketch.
export function litter(parents: Sketch[], pool: string[], count: number, far: number, seed: number, hold: Hold = HOLD): Sketch[] {
  const r = random(seed);
  const bell = () => (r() + r() + r() - 1.5) / 1.5;
  const any = () => pool[Math.floor(r() * pool.length)];
  const palettes = hold.colour ? [] : palettesOf(pool);
  return Array.from({ length: count }, (_, i) => {
    const a = parents[i % parents.length];
    const b = parents.length > 1 ? parents[(i + 1 + Math.floor(r() * (parents.length - 1))) % parents.length] : a;
    let rule = !hold.program && a !== b && r() < 0.5 ? b.rule : a.rule;
    if (!hold.program && far > 0.3 && r() < far * 0.55) rule = far > 0.6 && r() < 0.5 ? RULES[Math.floor(r() * RULES.length)] : kin(rule)[Math.floor(r() * kin(rule).length)];
    const n = { ...a.n };
    const used = genesOf(rule);
    for (const k of GENES) {
      if (hold.colour && (k === "tone" || k === "ground" || k === "margin")) continue;
      const x = r();
      n[k] = x < 0.42 ? a.n[k] : x < 0.84 ? b.n[k] : (a.n[k] + b.n[k]) / 2;
      if (k === "margin" || k === "tone") continue;
      // Even close to the parents each child must be different to see.
      if (r() < (used.includes(k) ? lerp(0.45, 0.85, far) : 0.2)) n[k] = clamp(n[k] + bell() * lerp(0.16, 0.75, far));
    }
    const from = (k: "form" | "other" | "tint") => (hold.image ? a[k] : r() < far * 0.45 ? any() : a !== b && r() < 0.5 ? b[k] : a[k]);
    const inks = hold.colour ? a.inks : palettes.length && r() < far * 0.6 ? palettes[Math.floor(r() * palettes.length)].inks : r() < 0.5 ? b.inks : a.inks;
    return { id: uid("k"), rule, form: from("form"), other: from("other"), tint: hold.colour ? a.tint : from("tint"), inks, n, seed: r() < 0.5 ? a.seed : r(), parents: [...new Set([a.id, b.id])] };
  });
}

// One recipe on many images: a set that belongs together.
export function series(s: Sketch, forms: string[]): Sketch[] {
  return forms.map((form, i) => (form === s.form ? s : { ...s, id: uid("k"), form, other: forms[(i + 1) % forms.length], n: { ...s.n, x: 0.5, y: 0.5 }, parents: [s.id] }));
}

interface Saved {
  litters: Sketch[][];
  picks: string[];
  far: number;
  pool: string[];
  hold?: Hold;
}

class Breeding {
  litters: Sketch[][] = [];
  picks: string[] = [];
  far = 0.45;
  large: string | null = null;
  pool: string[] = [];
  hold: Hold = { ...HOLD };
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
      const { litters, picks, far, pool, hold } = this;
      idb.put("state", "breed", { litters: litters.slice(-24), picks, far, pool, hold } satisfies Saved).catch((err) => console.warn("Sketches not saved:", err));
    }, 500);
  }

  get now(): Sketch[] {
    return this.litters[this.litters.length - 1] ?? [];
  }
  find = (id: string | null) => this.now.find((s) => s.id === id);

  // What someone liked or pointed at. When that changed, breeding starts anew.
  private wanted(): string[] {
    const liked = [...play.likes].sort((a, b) => b[1] - a[1]).map(([r]) => r).slice(0, 8);
    const parts = play.kept.flatMap((p) => p.yes.slice(0, play.kept.length > 2 ? 1 : 3)).map((s) => spot(s.ref, s.x, s.y, s.r));
    return [...parts, ...liked];
  }

  async open(count: number) {
    this.count = count;
    if (!this.loaded) {
      this.loaded = true;
      const s = await idb.get<Saved>("state", "breed").catch(() => undefined);
      const known = (k: string) => store.lib.indexOf(partOf(k).ref) >= 0;
      if (s?.litters.length && s.litters.flat().every((x) => [x.form, x.other, x.tint].every(known) && RULES.includes(x.rule))) {
        // Sketches from before had no margin and no inks of their own.
        const full = (x: Sketch): Sketch => ({ ...x, n: { ...x.n, margin: x.n.margin ?? 0, tone: x.n.tone ?? 0 } });
        Object.assign(this, { litters: s.litters.map((l) => l.map(full)), picks: s.picks, far: s.far, pool: s.pool, hold: { ...HOLD, ...s.hold } });
      }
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
    // On a fresh page nothing is lost when it gets as short as the screen.
    if (less < 0 && this.litters.length === 1 && !this.picks.length && !this.large) {
      this.litters = [this.now.slice(0, count)];
      this.emit();
    }
    if (less <= 0 || this.now.length === 0) return;
    this.litters = [...this.litters.slice(0, -1), [...this.now, ...this.more(less)]];
    this.emit();
  }

  // Additions to a page follow what the page has in common.
  private more(n: number): Sketch[] {
    const new_ = firstLitter(this.pool, this.now.length + n, Math.random(), this.hold).slice(-n);
    const first = this.now[0];
    return new_.map((s) => ({ ...s, ...(this.hold.colour ? { inks: first.inks, tint: first.tint, n: { ...s.n, margin: first.n.margin, tone: first.n.tone } } : {}), ...(this.hold.program ? { rule: first.rule } : {}), ...(this.hold.image ? { form: first.form } : {}) }));
  }

  fresh() {
    this.litters = [...this.litters, firstLitter(this.pool, this.count, Math.random(), this.hold)];
    this.picks = [];
    this.emit();
  }

  // The picked ones stay where they are, their children take the other places.
  next() {
    const parents = this.now.filter((s) => this.picks.includes(s.id));
    if (parents.length === 0) return this.fresh();
    const kids = litter(parents, this.pool, this.count - Math.min(parents.length, this.count - 1), this.far, Math.random(), this.hold);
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
  // Change a sketch by hand. Shared colours change on the whole page.
  edit(id: string, change: Partial<Omit<Sketch, "n">> & { n?: Partial<Genes> }) {
    const { n, inks, ...rest } = change;
    const page: Partial<Genes> = {};
    if (this.hold.colour && n) for (const k of ["margin", "tone"] as const) if (n[k] !== undefined) page[k] = n[k];
    this.litters = [...this.litters.slice(0, -1), this.now.map((s) => {
      const me = s.id === id;
      const all = this.hold.colour;
      if (!me && !(all && (inks || Object.keys(page).length))) return s;
      return { ...s, ...(me ? rest : {}), ...(inks && (me || all) ? { inks } : {}), n: { ...s.n, ...(me ? n : page) } };
    })];
    this.emit();
  }
  keep(k: keyof Hold) {
    this.hold = { ...this.hold, [k]: !this.hold[k] };
    this.emit();
  }

  // The same recipe on the other images, and on images that are like them.
  set(id: string) {
    const s = this.find(id);
    if (!s) return;
    const own = [s.form, ...this.pool.filter((k) => k !== s.form)];
    const forms = [...own, ...alike(own, this.count)].slice(0, this.count);
    this.litters = [...this.litters, series(s, forms)];
    this.picks = [];
    this.large = null;
    this.emit();
  }
}

// Images that are like these, nearest first.
export function alike(keys: string[], n: number): string[] {
  const refs = new Set(keys.map((k) => partOf(k).ref));
  const own = [...refs].map((r) => store.lib.get(r)).filter((it) => !!it);
  return store.lib.items
    .filter((it) => !refs.has(it.id) && !store.lib.unread.has(it.id))
    .map((it) => ({ id: it.id, s: Math.max(...own.map((o) => dot(o.fused, it.fused))) - it.hub * 0.3 }))
    .sort((a, b) => b.s - a.s).slice(0, n).map((q) => q.id);
}

export const breeding = new Breeding();
