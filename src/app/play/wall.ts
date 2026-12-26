// Detail: taste at the level of parts. Point at a part of an image and the same
// thing lights up everywhere; a click gathers it, every image moved in on its
// own match and shown at the same size. Then yes and no sharpen what the part
// is. Several parts can be looked for together, or in between.

import { DETAIL_DIM, DETAIL_GRID, PARTS } from "@/lib/details";
import { Spring } from "../engine/spring";
import { TERMS } from "../lexicon";
import { store } from "../store";
import { clamp, lerp } from "../types";
import type { Box } from "./cells";
import { roundRect, type Fit as Place, type Painter } from "./paint";
import { bestIn, blend, compare, radiusOf, type Board, type Fit, type Match, type Part, type Spot } from "./parts";
import { play } from "./state";

const G: number = DETAIL_GRID;
const D: number = DETAIL_DIM;
const P: number = PARTS;
const GLIDE = { stiffness: 120, damping: 0.92 };
const TOUCH_SLOP = 8;
const THROW = 54;
const REVEAL = 900; // ms
const SURE = 0.67; // above it a match is shown as the same thing, below it as a question
const STEPS = 9; // on the way from one part to the next

const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

const circle = (x: number, y: number, r: number) => Array.from({ length: 48 }, (_, k) => (k % 2 ? y + Math.sin(((k - 1) / 48) * 6.2832) * r : x + Math.cos((k / 48) * 6.2832) * r));
const COARSE = typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches;

// A crop that is to be laid out.
interface Laid {
  ref: string;
  x: number;
  y: number;
  span: number;
  large: boolean;
  ask: "" | "no" | "both";
  near?: boolean; // close, but not it: shown apart, under a line
}

interface Tile {
  ref: string;
  x: Spring;
  y: Spring;
  w: Spring;
  h: Spring;
  u: Spring; // middle of the crop
  v: Spring;
  s: Spring; // height of the crop as a share of the image
  a: Spring; // how sure the match is
  dot: Spring; // 1 when it is an example
  ask: "" | "no" | "both"; // the buttons on it: take it out, or say yes or no
  wait: number;
}

// What a part was found to be: one match for every image.
export interface Found {
  fit: Fit;
  best: Match[]; // by image index
  sure: Float32Array; // 0..1 by image index
  count: number;
  name: string;
  stamp?: string; // the examples it was found from
}

export class Wall {
  private bytes = new Map<string, Int8Array>();
  private tiles: Tile[] = [];
  private box: Box = { x: 0, y: 0, w: 1, h: 1 };
  private live: Spot | null = null; // under the pointer
  private lightFor = "";
  private light = new Uint8Array(0);
  private dirty = true;
  dark = new Spring(0); // how far unlit parts have gone away
  private scroll = new Spring(0);
  private speed = 0;
  private length = 0;
  private key = "";
  private seenView = "";
  private press: { x: number; y: number; s0: number; t: number; kind: "tap" | "scroll" | "look" | "circle" | "throw"; tile: Tile | null; dx: number; dy: number; mouse: boolean; from: Spot | null } | null = null;
  private loading = false;
  ready = false;
  private outline: number[] = [];
  private path: string[] = []; // the order of the images between parts
  private left = 0; // where the wall was scrolled to
  private until = 0; // until then the light shows on the wall what was found
  private get reveal() {
    return performance.now() < this.until;
  }
  label: { y: number; text: string } | null = null; // the line above the unsure ones
  tag: HTMLElement | null = null; // its element, set by React
  private over: Tile | null = null; // under the pointer
  private cache = new Map<string, Fit>();
  private cacheFor = "";
  private studied = "";
  found = new Map<string, Found>();

  async load(changed: () => void) {
    if (this.ready || this.loading) return;
    this.loading = true;
    try {
      const res = await fetch("/details.bin");
      if (!res.ok) throw new Error(`Details: ${res.status}`);
      const all = new Int8Array(await res.arrayBuffer());
      const size = P * D;
      store.lib.items.slice(0, store.lib.boardSize).forEach((it, i) => this.bytes.set(it.id, all.subarray(i * size, (i + 1) * size)));
      this.ready = true;
      this.key = "";
      changed();
    } catch (err) {
      console.warn("Details did not load:", err);
    } finally {
      this.loading = false;
    }
  }
  private of = (ref: string) => this.bytes.get(ref) ?? store.lib.parts.get(ref);
  private board(): Board {
    const items = store.lib.items;
    return { ids: items.map((it) => it.id), aspect: items.map((it) => store.aspect(it.id)), bytes: items.map((it) => this.of(it.id)) };
  }

  resize(box: Box) {
    if (Math.abs(this.box.w - box.w) + Math.abs(this.box.h - box.h) + Math.abs(this.box.y - box.y) > 0.5) this.key = "";
    this.box = box;
  }

  // ---- finding ---------------------------------------------------------------------

  private fitOf(s: Spot, board: Board): Fit | null {
    const stamp = `${board.ids.length}|${store.lib.parts.size}|${this.ready}`;
    if (stamp !== this.cacheFor) {
      this.cache.clear();
      this.cacheFor = stamp;
    }
    const key = `${s.ref}|${s.x.toFixed(4)}|${s.y.toFixed(4)}|${s.r.toFixed(4)}`;
    let f = this.cache.get(key);
    if (!f) {
      f = compare(s, board) ?? undefined;
      if (!f) return null;
      if (this.cache.size > 48) this.cache.delete(this.cache.keys().next().value!);
      this.cache.set(key, f);
    }
    return f;
  }

  // Look for every part that changed, and tell the other ways of playing.
  study() {
    const lib = `${store.lib.items.length}|${store.lib.parts.size}|${store.lib.unread.size}`;
    const stamp = (p: Part) => `${lib}|${JSON.stringify([p.yes, p.no])}`;
    const key = `${lib}|${play.parts.map((p) => p.id + stamp(p)).join()}`;
    if (!this.ready || key === this.studied) return;
    this.studied = key;
    const before = this.found;
    this.found = new Map();
    const board = play.parts.length ? this.board() : null;
    if (board) for (const p of play.parts) {
      const same = before.get(p.id);
      const f = same?.stamp === stamp(p) ? same : this.search(p, board);
      if (f) this.found.set(p.id, Object.assign(f, { stamp: stamp(p) }));
    }
    const all = play.kept.flatMap((p) => this.found.get(p.id) ?? []);
    play.matches.clear();
    if (board && all.length) board.ids.forEach((ref, i) => play.matches.set(ref, all.reduce((s, f) => s + f.sure[i], 0) / all.length));
    play.tell(new Map([...this.found].map(([id, f]) => [id, { name: f.name, count: f.count }])));
  }

  private search(p: Part, board: Board): Found | null {
    const yes = p.yes.map((s) => this.fitOf(s, board)).filter((f): f is Fit => !!f);
    if (yes.length === 0) return null;
    const no = p.no.map((s) => this.fitOf(s, board)).filter((f): f is Fit => !!f);
    const fit = blend(yes, no);
    const r = radiusOf(p);
    const own = new Map(p.yes.map((s) => [s.ref, s]));
    const out = new Set(p.no.map((s) => s.ref));
    const best = board.ids.map((ref, i): Match => {
      const s = own.get(ref);
      return s ? { ...s, score: 1 } : board.bytes[i] ? bestIn(fit, i, r) : { x: 0.5, y: 0.5, r, score: -1 };
    });
    // A match is sure when it stands out from the usual image, and is good in
    // itself. So a rare part gives a few images, and a common one gives many.
    const scores = best.filter((_, i) => !own.has(board.ids[i])).map((m) => m.score).sort((a, b) => b - a);
    const usual = scores[scores.length >> 1] ?? 0;
    const top = Math.max(usual + 0.12, ((scores[0] ?? 0) + (scores[1] ?? 0) + (scores[2] ?? 0)) / 3);
    const sure = Float32Array.from(best, (m, i) => (own.has(board.ids[i]) ? 1 : out.has(board.ids[i]) ? 0 : smooth(0.46, 0.82, (m.score - usual) / (top - usual)) * smooth(0.5, 0.76, m.score)));
    return { fit, best, sure, count: sure.filter((s) => s > SURE).length, name: nameOf(board.ids, sure) };
  }

  // The images that show a part best, for the sheet and for breeding.
  bestOf(id: string, n: number): (Match & { ref: string; sure: number })[] {
    const f = this.found.get(id);
    if (!f) return [];
    return store.lib.items.map((it, i) => ({ ref: it.id, sure: f.sure[i], ...f.best[i] })).filter((m) => m.sure > 0.25).sort((a, b) => b.sure - a.sure || b.score - a.score).slice(0, n);
  }

  // The light map of what was found.
  private shine(fits: Fit[]) {
    const items = store.lib.items;
    if (this.light.length !== items.length * P) this.light = new Uint8Array(items.length * P);
    const sims = fits[0].score.map((s, j) => Math.max(s, ...fits.slice(1).map((f) => f.score[j])));
    // Lit is what stands out on this board, so a plain ground does not light
    // everything and a rare thing is still found.
    const count = new Uint32Array(512);
    let total = 0;
    for (const s of sims) {
      if (s <= -1) continue;
      count[clamp(Math.floor((s + 1) * 256), 0, 511)]++;
      total++;
    }
    const at = (share: number) => {
      let seen = 0;
      for (let k = 511; k >= 0; k--) if ((seen += count[k]) >= total * share) return (k + 0.5) / 256 - 1;
      return -1;
    };
    const lo = at(0.06);
    const hi = Math.max(lo + 0.08, at(0.004));
    for (let i = 0; i < sims.length; i++) this.light[i] = sims[i] <= -1 ? 0 : clamp((sims[i] - lo) / (hi - lo)) * 255;
    this.dirty = true;
  }

  // ---- layout ----------------------------------------------------------------------

  private layout() {
    const { w } = this.box;
    const items = store.lib.items;
    const by = new Map(this.tiles.map((t) => [t.ref, t]));
    const first = this.tiles.length === 0;
    const placed = new Set<string>();
    const place = (ref: string, x: number, y: number, tw: number, th: number, u: number, v: number, s: number, a: number, k: number, dot = 0, ask: Tile["ask"] = "") => {
      placed.add(ref);
      let t = by.get(ref);
      if (!t) {
        t = { ref, x: new Spring(x), y: new Spring(first ? y + 60 : y), w: new Spring(first ? tw : 0), h: new Spring(first ? th : 0), u: new Spring(u), v: new Spring(v), s: new Spring(s), a: new Spring(a), dot: new Spring(0), ask: "", wait: 0 };
        this.tiles.push(t);
      }
      t.x.to = x; t.y.to = y; t.w.to = tw; t.h.to = th; t.u.to = u; t.v.to = v; t.s.to = s; t.a.to = a; t.dot.to = dot;
      t.ask = ask;
      t.wait = Math.min(k * 0.006, 0.24);
    };
    const phone = w < 600;
    const gap = phone ? 6 : 10;
    const view = this.showing;
    this.label = null;

    if (view === "wall") {
      this.path = [];
      // Whole images. What someone likes in the Field comes first.
      const cols = phone ? 3 : clamp(Math.round(w / 168), 4, 12);
      const tw = (w - gap * (cols - 1)) / cols;
      const y = new Array(cols).fill(0);
      const faders = play.faders();
      const order = play.likes.size ? items.map((it, i) => ({ id: it.id, s: play.score(i, faders) })).sort((a, b) => b.s - a.s).map((q) => q.id) : items.map((it) => it.id);
      order.forEach((ref, k) => {
        const c = y.indexOf(Math.min(...y));
        const th = tw / store.aspect(ref);
        place(ref, c * (tw + gap) + tw / 2, y[c] + th / 2, tw, th, 0.5, 0.5, 1, 1, k);
        y[c] += th + gap;
      });
      this.length = Math.max(...y);
    } else {
      const cols = phone ? 3 : clamp(Math.round(w / 176), 4, 10);
      const list: Laid[] = view === "part" ? this.asPart() : view === "both" ? this.asBoth() : this.asPath();
      this.path = view === "between" ? list.map((q) => q.ref) : [];
      // Squares in rows, large ones where they fit.
      const pack = (items: Laid[], cols: number, top: number, first: number) => {
        const c = (w - gap * (cols - 1)) / cols;
        const full: boolean[][] = [];
        const free = (x: number, y: number, n: number) => {
          for (let v = 0; v < n; v++) for (let u = 0; u < n; u++) if (x + u >= cols || full[y + v]?.[x + u]) return false;
          return true;
        };
        let from = 0;
        items.forEach((q, k) => {
          const n = q.large ? 2 : 1;
          let x = 0;
          let y = from;
          if (view === "between") {
            // Back and forth, so that neighbours on the path stay neighbours.
            y = Math.floor(k / cols);
            x = y % 2 ? cols - 1 - (k % cols) : k % cols;
          } else {
            while (!free(x, y, n)) if (++x >= cols) [x, y] = [0, y + 1];
          }
          for (let v = 0; v < n; v++) for (let u = 0; u < n; u++) (full[y + v] ??= [])[x + u] = true;
          while (full[from] && Array.from({ length: cols }, (_, u) => full[from][u]).every(Boolean)) from++;
          const size = c * n + gap * (n - 1);
          const a = store.aspect(q.ref);
          const whole = Math.min(1, a); // the largest square, as a share of the height
          const s = lerp(whole, clamp(q.span, 0.09, whole), play.close);
          place(q.ref, x * (c + gap) + size / 2, top + y * (c + gap) + size / 2, size, size, clamp(q.x, s / 2 / a, 1 - s / 2 / a), clamp(q.y, s / 2, 1 - s / 2), s, 1, first + k, q.large ? 1 : 0, q.ask);
        });
        return top + full.length * (c + gap);
      };
      const sure = list.filter((q) => !q.near);
      const maybe = list.filter((q) => q.near);
      this.length = pack(sure, cols, 0, 0);
      if (maybe.length) {
        // The unsure ones have their own place, under a line that says so.
        this.label = { y: this.length + 26, text: view === "both" ? "Close to it" : sure.length > 1 ? "Maybe" : "Nothing is quite the same. Maybe one of these?" };
        const more = phone ? 3 : cols + 1;
        this.length = pack(maybe.slice(0, more * 2), more, this.length + 48, sure.length);
      }
    }
    // The others shrink where they are.
    const known = new Set(items.map((it) => it.id));
    this.tiles = this.tiles.filter((t) => known.has(t.ref));
    for (const t of this.tiles) {
      if (placed.has(t.ref)) continue;
      t.w.to = t.h.to = t.dot.to = 0;
      t.wait = 0;
    }
    this.scroll.to = clamp(this.scroll.to, 0, this.max);
  }
  // What is on screen: right after a click still the wall, with the light on.
  private get showing() {
    return this.reveal ? "wall" : play.look;
  }
  private get max() {
    return Math.max(0, this.length - this.box.h);
  }

  private asPart() {
    const p = play.part;
    const f = p && this.found.get(p.id);
    if (!f) return [];
    const yes = new Set(p.yes.map((s) => s.ref));
    const order = p.yes.map((s) => s.ref);
    const list = store.lib.items.map((it, i) => ({
      ref: it.id, x: f.best[i].x, y: f.best[i].y, span: f.best[i].r * 2.5, sure: f.sure[i], score: f.best[i].score, large: yes.has(it.id),
      ask: (yes.has(it.id) ? (p.yes.length > 1 ? "no" : "") : f.sure[i] > SURE ? "no" : "both") as Tile["ask"],
    }));
    return list.filter((q) => q.sure > 0.03).map((q) => ({ ...q, near: q.ask === "both" })).sort((a, b) => Number(b.large) - Number(a.large) || (a.large ? order.indexOf(a.ref) - order.indexOf(b.ref) : b.sure - a.sure || b.score - a.score));
  }

  // Images that have all parts, cut so that all of them are in view.
  private asBoth() {
    const fs = play.mix.map((p) => this.found.get(p.id)).filter((f): f is Found => !!f);
    const list = store.lib.items.map((it, i) => {
      const s = fs.map((f) => f.sure[i]);
      const m = fs.map((f) => f.best[i]);
      const a = store.aspect(it.id);
      const l = Math.min(...m.map((q) => q.x - (q.r / a) * 0.8));
      const r = Math.max(...m.map((q) => q.x + (q.r / a) * 0.8));
      const t = Math.min(...m.map((q) => q.y - q.r * 0.8));
      const b = Math.max(...m.map((q) => q.y + q.r * 0.8));
      const sure = 0.65 * Math.min(...s) + (0.35 * s.reduce((x, y) => x + y, 0)) / s.length;
      return { ref: it.id, x: (l + r) / 2, y: (t + b) / 2, span: Math.max((r - l) * a, b - t), sure, large: false, ask: "" as Tile["ask"] };
    }).sort((a, b) => b.sure - a.sure);
    const n = list.filter((q) => q.sure > 0.42).length;
    play.meet(n);
    // The next ones are shown apart. When nothing has all, they are all there is.
    return list.slice(0, Math.min(n, 60) + 14).map((q, k) => ({ ...q, near: n > 0 && k >= n }));
  }

  // From one part to the next, by way of the images that have something of
  // both. The way is cut into steps, and every step gets the images that fit it
  // best. Taking each image where it fits best would leave the middle empty.
  private asPath() {
    const parts = play.mix.filter((p) => this.found.has(p.id));
    const fs = parts.map((p) => this.found.get(p.id)!);
    const items = store.lib.items;
    const ends = new Set(parts.map((p) => p.yes[0].ref));
    const out: { ref: string; x: number; y: number; span: number; at: number; large: boolean; ask: Tile["ask"] }[] = [];
    parts.forEach((p, k) => {
      const s = p.yes[0];
      out.push({ ref: s.ref, x: s.x, y: s.y, span: s.r * 2.5, at: k, large: false, ask: "" });
    });
    const used = new Set(ends);
    for (let k = 0; k + 1 < fs.length; k++) {
      const [a, b] = [fs[k], fs[k + 1]];
      const fits: { i: number; p: number; step: number; m: number }[] = [];
      const top = new Float32Array(STEPS).fill(1e-6);
      items.forEach((it, i) => {
        if (!this.of(it.id) || ends.has(it.id)) return;
        const best = Array.from({ length: STEPS }, () => ({ m: 0, p: 0 }));
        for (let p = 0; p < P; p++) {
          const x = a.fit.score[i * P + p] - 0.16;
          const y = b.fit.score[i * P + p] - 0.16;
          if (x <= 0 && y <= 0) continue;
          const t = Math.atan2(Math.max(0, y), Math.max(0, x)) / (Math.PI / 2);
          const step = Math.min(STEPS - 1, Math.floor(t * STEPS));
          const m = Math.hypot(Math.max(0, x), Math.max(0, y));
          if (m > best[step].m) best[step] = { m, p };
        }
        best.forEach((q, step) => {
          if (q.m < 0.12) return;
          fits.push({ i, p: q.p, step, m: q.m });
          top[step] = Math.max(top[step], q.m);
        });
      });
      const room = new Uint8Array(STEPS).fill(3);
      fits.sort((p, q) => q.m / top[q.step] - p.m / top[p.step]);
      for (const f of fits) {
        const ref = items[f.i].id;
        if (!room[f.step] || used.has(ref)) continue;
        room[f.step]--;
        used.add(ref);
        const r = lerp(radiusOf(parts[k]), radiusOf(parts[k + 1]), (f.step + 0.5) / STEPS);
        const more = f.m / top[f.step];
        out.push({ ref, x: ((f.p % G) + 0.5) / G, y: (Math.floor(f.p / G) + 0.5) / G, span: r * 2.5, at: k + (f.step + 0.5 + (f.step < STEPS / 2 ? 1 - more : more - 1) * 0.9) / STEPS, large: false, ask: "" });
      }
    }
    return out.sort((p, q) => p.at - q.at);
  }

  // ---- fingers ---------------------------------------------------------------------

  private tileAt(x: number, y: number): Tile | null {
    const px = x - this.box.x;
    const py = y - this.box.y + this.scroll.x;
    return this.tiles.find((t) => t.w.to > 1 && Math.abs(px - t.x.x) <= t.w.x / 2 && Math.abs(py - t.y.x) <= t.h.x / 2) ?? null;
  }
  // The part of an image under a point.
  at(x: number, y: number): Spot | null {
    const t = this.tileAt(x, y);
    if (!t) return null;
    const a = store.aspect(t.ref);
    const px = x - this.box.x - t.x.x;
    const py = y - this.box.y + this.scroll.x - t.y.x;
    return { ref: t.ref, x: clamp(t.u.x + ((px / t.h.x) * t.s.x) / a), y: clamp(t.v.x + (py / t.h.x) * t.s.x), r: play.lens };
  }
  hover(x: number, y: number): boolean {
    this.over = this.tileAt(x, y);
    if (!this.press) this.live = play.look === "wall" ? this.at(x, y) : null;
    return !!this.over;
  }
  leave() {
    this.over = null;
    if (!this.press) this.live = null;
  }

  // The buttons on a tile: no on the left, yes on the right.
  private buttons(t: Tile): { no: [number, number] | null; yes: [number, number] | null; r: number } {
    const r = clamp(t.w.x * 0.105, 13, 17);
    const y = this.box.y + t.y.x - this.scroll.x + t.h.x / 2 - r - 8;
    const x = this.box.x + t.x.x;
    const l = x - t.w.x / 2 + r + 8;
    return { r, no: t.ask ? [l, y] : null, yes: t.ask === "both" ? [x + t.w.x / 2 - r - 8, y] : null };
  }
  private buttonAt(t: Tile, x: number, y: number): "yes" | "no" | null {
    const b = this.buttons(t);
    const on = (p: [number, number] | null) => p && Math.hypot(x - p[0], y - p[1]) < b.r + 7;
    return on(b.no) ? "no" : on(b.yes) ? "yes" : null;
  }
  down(x: number, y: number, mouse: boolean) {
    this.press = { x, y, s0: this.scroll.x, t: performance.now(), kind: "tap", tile: this.tileAt(x, y), dx: 0, dy: 0, mouse, from: this.at(x, y) };
    this.speed = 0;
    this.scroll.jump(this.scroll.x);
  }
  move(x: number, y: number, dt: number) {
    const p = this.press;
    if (!p) return;
    p.dx = x - p.x;
    p.dy = y - p.y;
    if (p.kind === "tap" && Math.hypot(p.dx, p.dy) > TOUCH_SLOP) {
      const wall = play.look === "wall";
      if (p.mouse) p.kind = !p.tile ? "scroll" : wall ? "circle" : play.look === "part" ? "throw" : "scroll";
      else p.kind = play.look === "part" && p.tile && Math.abs(p.dx) > Math.abs(p.dy) * 1.2 ? "throw" : "scroll";
    }
    if (p.kind === "look") this.live = this.at(x, y);
    else if (p.kind === "circle" && p.tile && p.from) this.live = { ...p.from, r: clamp((Math.hypot(p.dx, p.dy) / p.tile.h.x) * p.tile.s.x, 0.03, 0.45) };
    else if (p.kind === "scroll") {
      const last = this.scroll.x;
      const want = p.s0 - p.dy;
      this.scroll.jump(want < 0 ? want * 0.35 : want > this.max ? this.max + (want - this.max) * 0.35 : want);
      this.speed = lerp(this.speed, (this.scroll.x - last) / Math.max(dt, 0.004), 0.4);
    }
  }
  up(x: number, y: number) {
    const p = this.press;
    this.press = null;
    if (!p) return;
    if (p.kind === "scroll") {
      this.scroll.v = this.speed;
      this.scroll.to = clamp(this.scroll.x + this.speed * 0.32, 0, this.max);
      return;
    }
    if (p.kind === "throw") {
      const t = p.tile!;
      if (Math.hypot(p.dx, p.dy) > THROW) {
        // It leaves from where the hand let go.
        t.x.x += p.dx;
        t.y.x += p.dy;
        this.answer(t.ref, false);
      } else {
        t.x.x += p.dx;
        t.y.x += p.dy;
      }
      return;
    }
    if (p.kind === "circle") {
      const s = this.live;
      this.live = null;
      if (s) {
        play.lens = s.r;
        this.start(s, true);
      }
      return;
    }
    const s = this.at(x, y);
    this.live = null;
    if (!s) return;
    if (this.reveal) return;
    if (play.look === "part") {
      const t = this.tileAt(x, y)!;
      const hit = this.buttonAt(t, x, y);
      if (hit === "no") this.answer(s.ref, false);
      else if (hit === "yes" || t.ask === "both") this.answer(s.ref, true);
      return;
    }
    if (play.look === "wall") this.start(s, true);
    else {
      // Something found with several parts, or in between, is a part of its own.
      const t = this.tileAt(x, y)!;
      this.start({ ref: t.ref, x: t.u.x, y: t.v.x, r: clamp(t.s.to / 2.5, 0.04, 0.4) });
    }
  }
  cancel() {
    this.press = null;
  }
  wheel(dy: number) {
    this.scroll.jump(clamp(this.scroll.x + dy, 0, this.max));
  }

  // Look for a part. From the wall, the light first shows where it was found.
  start(s: Spot, show = false) {
    if (!this.of(s.ref)) return;
    this.live = null;
    this.until = show && !matchMedia("(prefers-reduced-motion: reduce)").matches ? performance.now() + REVEAL : 0;
    store.signal("look", [s.ref]);
    play.addPart(s);
  }
  // Yes: this is the same thing. No: it only looks like it. On an example both
  // take the example back.
  answer(ref: string, yes: boolean) {
    const p = play.part;
    const f = p && this.found.get(p.id);
    if (!f) return;
    const m = f.best[store.lib.indexOf(ref)];
    const s: Spot = { ref, x: m.x, y: m.y, r: m.r };
    const is = p.yes.some((q) => q.ref === ref);
    if (is) {
      // Not an example any more; that does not make it wrong.
      if (p.yes.length > 1) play.changePart(p.id, { yes: p.yes.filter((q) => q.ref !== ref) });
      return;
    }
    if (yes) {
      play.changePart(p.id, { yes: [...p.yes, s], no: p.no.filter((q) => q.ref !== ref) });
      store.signal("look", [ref]);
    } else play.changePart(p.id, { no: [...p.no.filter((q) => q.ref !== ref), s] });
  }

  // ---- frame -----------------------------------------------------------------------

  step(dt: number, rev: number): boolean {
    const p = this.press;
    if (p && p.kind === "tap" && !p.mouse && play.look === "wall" && performance.now() - p.t > 220) {
      p.kind = "look"; // resting: the light follows the finger
      this.live = this.at(p.x, p.y);
    }
    this.study();
    const view = `${this.showing}|${play.active}`;
    const key = `${view}|${rev}|${this.box.w}|${this.box.h}|${store.lib.items.length}|${store.lib.parts.size}|${this.ready}`;
    if (key !== this.key) {
      this.key = key;
      // Each view starts at its top, but the wall is found again where it was left.
      const page = this.showing === "wall" ? "wall" : view;
      if (page !== this.seenView) {
        if (this.seenView === "wall") this.left = this.scroll.to;
        this.scroll.to = page === "wall" ? this.left : 0;
      }
      this.seenView = page;
      this.layout();
    }
    const wall = play.look === "wall";
    const fits = wall ? [] : (play.look === "part" ? [play.part] : play.mix).map((q) => q && this.found.get(q.id)?.fit).filter((f): f is Fit => !!f);
    const id = fits.length ? `${play.look}|${play.active}|${this.studied}` : this.lightFor;
    if (id !== this.lightFor) {
      this.shine(fits);
      this.lightFor = id;
    }
    // Everything else goes away for a moment. After that the crops say enough,
    // unless whole images are shown.
    this.dark.to = this.reveal ? 1 : fits.length ? 0.9 * (1 - play.close) ** 1.5 : 0;
    let busy = !!p || this.reveal;
    if (this.dark.step(dt, { stiffness: 200, damping: 1 }, 0.004)) busy = true;
    if (this.scroll.step(dt, { stiffness: 60, damping: 1 }, 0.1)) busy = true;
    for (const t of this.tiles) {
      if (t.wait > 0) {
        t.wait -= dt;
        busy = true;
        continue;
      }
      for (const s of [t.x, t.y, t.w, t.h]) if (s.step(dt, GLIDE, 0.05)) busy = true;
      for (const s of [t.u, t.v, t.s]) if (s.step(dt, GLIDE, 0.0005)) busy = true;
      if (t.a.step(dt, GLIDE, 0.004)) busy = true;
      if (t.dot.step(dt, { stiffness: 380, damping: 0.62 }, 0.002)) busy = true;
    }
    return busy;
  }

  draw(g: Painter, H: number) {
    if (this.tag) {
      const y = this.label ? this.box.y + this.label.y - this.scroll.x : -99;
      this.tag.style.transform = `translate(${this.box.x}px, ${y}px)`;
      this.tag.style.opacity = this.label && y > this.box.y - 10 ? "1" : "0";
      if (this.label && this.tag.textContent !== this.label.text) this.tag.textContent = this.label.text;
    }
    if (this.dirty && this.light.length) {
      g.setLight(this.light, store.lib.items.length);
      this.dirty = false;
    }
    const p = this.press;
    const held = p?.kind === "throw" ? p.tile : null;
    for (const t of this.tiles) if (t !== held) this.tile(g, t, H, 0, 0, 1);
    if (held) this.tile(g, held, H, p!.dx, p!.dy, Math.hypot(p!.dx, p!.dy) > THROW ? 0.45 : 1);
    // Short bars join the images in the order of the path.
    const by = new Map(this.tiles.map((t) => [t.ref, t]));
    for (let k = 0; k + 1 < this.path.length; k++) {
      const a = by.get(this.path[k]);
      const b = by.get(this.path[k + 1]);
      if (!a || !b || a.wait > 0 || b.wait > 0) continue;
      const dx = b.x.x - a.x.x;
      const dy = b.y.x - a.y.x;
      // Only where they already lie side by side.
      if (Math.hypot(dx, dy) > a.w.to * 1.25) continue;
      const x = this.box.x + (a.x.x + b.x.x) / 2;
      const y = this.box.y + (a.y.x + b.y.x) / 2 - this.scroll.x;
      const long = a.w.to * 0.09 + 10;
      const flat = Math.abs(dx) > Math.abs(dy);
      const bar = (l: number, t: number) => roundRect(x - (flat ? l : t) / 2, y - (flat ? t : l) / 2, flat ? l : t, flat ? t : l, t / 2);
      g.fill(bar(long + 4, 9), [0.949, 0.949, 0.945]);
      g.fill(bar(long, 5), [0.133, 0.133, 0.133]);
    }
    const s = this.live;
    if (s && play.look === "wall") {
      const t = this.tiles.find((q) => q.ref === s.ref);
      if (t) {
        const k = t.h.x / t.s.x; // px for the whole height of the image
        const x = this.box.x + t.x.x + (s.x - t.u.x) * k * store.aspect(t.ref);
        const y = this.box.y + t.y.x - this.scroll.x + (s.y - t.v.x) * k;
        const ring = (r: number) => Array.from({ length: 96 }, (_, i) => (i % 2 ? y + Math.sin(((i - 1) / 96) * 6.2832) * r : x + Math.cos((i / 96) * 6.2832) * r));
        g.ring(ring(s.r * k + 1.2), 1.2, [0, 0, 0], 0.35);
        g.ring(ring(s.r * k), 2.4, [1, 1, 1]);
      }
    }
    g.flush();
  }

  private tile(g: Painter, t: Tile, H: number, dx: number, dy: number, fade: number) {
    const x = this.box.x + t.x.x + dx;
    const y = this.box.y + t.y.x - this.scroll.x + dy;
    const w = t.w.x;
    const h = t.h.x;
    if (w < 2 || h < 2 || y + h / 2 < -20 || y - h / 2 > H + 20) return;
    roundRect(x - w / 2, y - h / 2, w, h, Math.min(18, w * 0.13), this.outline);
    const a = store.aspect(t.ref);
    const fit: Place = { x, y, u: t.u.x, v: t.v.x, sx: t.s.x / a / h, sy: t.s.x / h };
    g.image(this.outline, fit, t.ref, Math.max(w, h) / t.s.x, { light: this.of(t.ref) ? store.lib.indexOf(t.ref) : -1, alpha: t.a.x * fade });
    // Yes and no, where there is something to decide. On what is surely the same
    // only while the pointer is there; a finger has no pointer.
    if (t.ask && w > 60 && (t.ask === "both" || this.over === t || COARSE)) {
      const b = this.buttons(t);
      for (const [at, yes] of [[b.no, false], [b.yes, true]] as const) {
        if (!at) continue;
        const [cx, cy] = [at[0] + dx, at[1] + dy];
        g.fill(circle(cx, cy, b.r + 1), [0, 0, 0], 0.1 * fade);
        g.fill(circle(cx, cy, b.r), [1, 1, 1], fade);
        const k = b.r * 0.36;
        const stroke = (x0: number, y0: number, x1: number, y1: number) => {
          const l = Math.hypot(x1 - x0, y1 - y0);
          const nx = ((y1 - y0) / l) * 1.1;
          const ny = (-(x1 - x0) / l) * 1.1;
          g.fill([x0 + nx, y0 + ny, x1 + nx, y1 + ny, x1 - nx, y1 - ny, x0 - nx, y0 - ny], [0.133, 0.133, 0.133], fade);
        };
        if (yes) {
          stroke(cx - k * 1.15, cy + k * 0.1, cx - k * 0.25, cy + k * 0.95);
          stroke(cx - k * 0.35, cy + k * 0.95, cx + k * 1.2, cy - k * 0.8);
        } else {
          stroke(cx - k, cy - k, cx + k, cy + k);
          stroke(cx - k, cy + k, cx + k, cy - k);
        }
      }
    }
    if (t.dot.x > 0.01) {
      const disc = (r: number) => circle(x + w / 2 - 20, y + h / 2 - 20, r);
      g.fill(disc(9 * t.dot.x), [1, 1, 1], fade);
      g.fill(disc(5.6 * t.dot.x), [1, 0.22, 0.36], fade);
    }
  }

  // Where the pointer looks.
  get looking() {
    return this.live;
  }
}

// The word that fits the images of a part best, compared with the whole board.
function nameOf(ids: string[], sure: Float32Array): string {
  const list = ids.map((_, i) => i).filter((i) => sure[i] > 0.4 && !store.lib.unread.has(ids[i])).sort((a, b) => sure[b] - sure[a]).slice(0, 9);
  if (list.length < 3) return "";
  const z = list.map((i) => store.lib.wordsOf(i));
  const s = TERMS.map((_, k) => {
    const v = z.map((q) => q[k]).sort((a, b) => a - b);
    const low = v[Math.floor(v.length * 0.25)];
    return low < 0.2 ? -1 : v.reduce((a, b) => a + Math.min(b, 3), 0) / v.length + low;
  });
  const order = TERMS.map((_, k) => k).sort((a, b) => s[b] - s[a]);
  if (s[order[0]] < 0.9) return "";
  const t = TERMS[order[0]].label;
  return t.charAt(0).toUpperCase() + t.slice(1);
}
