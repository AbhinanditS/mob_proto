// Field: a mosaic where the size of a stone is how much an image is wanted.
// Holding a stone makes it grow, and its relatives grow with it. Pulling it
// away throws it out, and its relatives shrink. Images that are off the field
// come in next to what they resemble, so there is always something new.

import { dot } from "@/lib/vectors";
import { Spring } from "../engine/spring";
import { store } from "../store";
import { clamp } from "../types";
import { inside, relax, site, soften, type Box, type Site } from "./cells";
import type { Painter } from "./paint";
import { play } from "./state";
import { Q } from "../measure";

interface Stone extends Site {
  ref: string;
  size: Spring; // the area asked for, moving
  zoom: number; // how large the image is in the stone, moving
  gone: boolean;
  mark: Spring; // 1 when liked
}

const HOLD = 1.1; // how much a second of holding adds
const TAP = 0.7;

export class Field {
  private stones: Stone[] = [];
  private box: Box = { x: 0, y: 0, w: 1, h: 1 };
  private rev = -1;
  private planned = 0;
  private count = 0;
  private press: { ref: string; x: number; y: number; dx: number; dy: number; t: number; pulled: boolean; held: number } | null = null;
  private settle = 0; // frames until the mosaic may rest
  private outline: number[] = [];

  constructor(private near: (a: string, b: string) => number = (a, b) => dot(store.lib.get(a)!.fused, store.lib.get(b)!.fused)) {}

  resize(box: Box) {
    const b = this.box;
    if (Math.abs(b.x - box.x) + Math.abs(b.y - box.y) + Math.abs(b.w - box.w) + Math.abs(b.h - box.h) < 0.5) return;
    // Stones keep their place in proportion.
    for (const s of this.stones) {
      s.x = box.x + ((s.x - b.x) / b.w) * box.w;
      s.y = box.y + ((s.y - b.y) / b.h) * box.h;
      s.w *= (box.w * box.h) / (b.w * b.h);
    }
    this.box = box;
    const grain = clamp(Math.sqrt(box.w * box.h) / 9, 80, 122);
    this.count = Math.round((box.w * box.h) / grain ** 2);
    this.rev = -1;
  }

  get shown(): string[] {
    return this.stones.filter((s) => !s.gone && s.area > 0).map((s) => s.ref);
  }
  rectOf(ref: string) {
    const s = this.stones.find((x) => x.ref === ref);
    return s && { x: s.cx, y: s.cy, r: Math.sqrt(s.area / Math.PI) };
  }

  // Who is on the field, and how large each one should be.
  private plan() {
    const lib = store.lib;
    const items = lib.items;
    const faders = Array.from({ length: Q }, (_, q) => play.fader(q));
    const score = items.map((_, i) => play.score(i, faders));
    const evidence = [...play.likes.values()].reduce((a, b) => a + Math.min(b, 1.5), 0) + play.drops.size * 0.3 + play.set.filter(Boolean).length * 0.7 + (play.matches.size ? play.details.length * 0.8 : 0);
    const n = Math.max(9, Math.min(items.length, Math.round(this.count / (1 + 0.26 * evidence))));
    const here = new Set(this.stones.filter((s) => !s.gone).map((s) => s.ref));
    let chosen: number[];
    if (evidence === 0) {
      // Nothing is known: images that are as different from each other as possible.
      chosen = here.size ? items.map((_, i) => i).filter((i) => here.has(items[i].id)) : [];
      const far = new Float32Array(items.length).fill(Infinity);
      const add = (i: number) => {
        for (let k = 0; k < items.length; k++) far[k] = Math.min(far[k], 1 - dot(items[k].fused, items[i].fused));
      };
      if (!chosen.length) chosen = [Math.floor(Math.random() * items.length)];
      chosen = chosen.slice(0, n);
      chosen.forEach(add);
      while (chosen.length < n) {
        let best = 0;
        for (let k = 1; k < items.length; k++) if (far[k] > far[best]) best = k;
        chosen.push(best);
        add(best);
      }
    } else {
      // Staying on the field is worth a little, so that it does not flicker.
      const order = items.map((_, i) => i).filter((i) => !play.drops.has(items[i].id)).sort((a, b) => score[b] + (here.has(items[b].id) ? 0.25 : 0) - score[a] - (here.has(items[a].id) ? 0.25 : 0));
      const liked = order.filter((i) => play.likes.has(items[i].id));
      // One in eight is from further out: a surprise that can change the course.
      const odd = Math.max(1, Math.round(n / 8));
      const best = order.filter((i) => !play.likes.has(items[i].id)).slice(0, Math.max(0, n - liked.length - odd));
      const rest = order.filter((i) => !liked.includes(i) && !best.includes(i)).slice(0, Math.max(odd * 8, 24));
      const stay = rest.filter((i) => here.has(items[i].id)).slice(0, odd);
      const fresh = rest.filter((i) => !stay.includes(i)).sort((a, b) => hash(items[a].id, play.likes.size) - hash(items[b].id, play.likes.size)).slice(0, odd - stay.length);
      chosen = [...liked, ...best, ...stay, ...fresh];
    }

    const total = this.box.w * this.box.h;
    const share = new Map<string, number>();
    const top = Math.max(...chosen.map((i) => score[i]));
    let sum = 0;
    for (const i of chosen) {
      const like = play.likes.get(items[i].id) ?? 0;
      const v = evidence === 0 ? 0.85 + 0.3 * hash(items[i].id, 1) : clamp(Math.exp((score[i] - top) * 0.62), 0.16, 1) * (1 + 1.15 * like);
      share.set(items[i].id, v);
      sum += v;
    }
    // No stone may crowd out the others: there must be something to choose.
    for (let pass = 0; pass < 4; pass++) {
      const most = sum * (0.26 - 0.1 * clamp((play.likes.size - 1) / 4));
      for (const [ref, v] of share) if (v > most) share.set(ref, most);
      sum = [...share.values()].reduce((a, b) => a + b, 0);
    }
    const now = new Map(this.stones.map((s) => [s.ref, s]));
    for (const s of this.stones) {
      const v = share.get(s.ref);
      s.gone = v === undefined;
      s.size.to = v === undefined ? 0 : (v / sum) * total;
    }
    for (const [ref, v] of share) {
      if (now.has(ref)) continue;
      const at = this.birth(ref);
      const s: Stone = { ...site(0, at.x, at.y), ref, size: new Spring(this.stones.length ? 30 : (v / sum) * total), zoom: 0, gone: false, mark: new Spring(0) };
      s.size.to = (v / sum) * total;
      this.stones.push(s);
    }
    this.settle = 150;
  }

  // A new stone starts next to the stone it resembles most.
  private birth(ref: string) {
    const b = this.box;
    const alive = this.stones.filter((s) => !s.gone && s.area > 0);
    if (alive.length < 6) {
      const it = store.lib.get(ref)!;
      const spread = (v: number) => clamp(0.5 + v * 0.55, 0.03, 0.97);
      return { x: b.x + spread(it.pos[0]) * b.w + hash(ref, 2) * 6, y: b.y + spread(it.pos[1]) * b.h + hash(ref, 3) * 6 };
    }
    let best = alive[0];
    let most = -Infinity;
    for (const s of alive) {
      const k = this.near(ref, s.ref) + (play.likes.has(s.ref) ? 0.06 : 0);
      if (k > most) {
        most = k;
        best = s;
      }
    }
    const a = hash(ref, 4) * Math.PI * 2;
    const r = Math.sqrt(best.area / Math.PI) * 0.9;
    return { x: best.cx + Math.cos(a) * r, y: best.cy + Math.sin(a) * r };
  }

  // ---- fingers -------------------------------------------------------------------

  hit(x: number, y: number): string | null {
    return this.stones.find((s) => !s.gone && inside(s.poly, x, y))?.ref ?? null;
  }
  down(x: number, y: number) {
    const ref = this.hit(x, y);
    this.press = ref ? { ref, x, y, dx: 0, dy: 0, t: performance.now(), pulled: false, held: 0 } : null;
  }
  move(x: number, y: number) {
    const p = this.press;
    if (!p) return;
    p.dx = x - p.x;
    p.dy = y - p.y;
    if (!p.pulled && Math.hypot(p.dx, p.dy) > 14) p.pulled = true;
  }
  up(quick: boolean) {
    const p = this.press;
    this.press = null;
    if (!p) return;
    if (p.pulled) {
      if (Math.hypot(p.dx, p.dy) > 56) this.drop(p.ref);
      return;
    }
    if (p.held > 0) {
      this.passed(p.ref);
      store.signal("keep", [p.ref]);
      play.emit();
    } else if (quick) {
      // The red dot takes a like back; anywhere else a tap adds to it.
      const s = this.stones.find((q) => q.ref === p.ref);
      const d = s && play.likes.has(p.ref) ? this.dotOf(s) : null;
      if (d && Math.hypot(p.x - d.x, p.y - d.y) < Math.max(24, d.r * 2)) this.unlike(p.ref);
      else this.like(p.ref, TAP);
    }
  }
  cancel() {
    this.press = null;
  }

  like(ref: string, by: number) {
    play.drops.delete(ref);
    play.likes.set(ref, Math.min(3, (play.likes.get(ref) ?? 0) + by));
    this.passed(ref);
    store.signal("keep", [ref]);
    play.emit();
  }
  unlike(ref: string) {
    play.likes.delete(ref);
    play.emit();
  }
  drop(ref: string) {
    play.likes.delete(ref);
    play.drops.set(ref, 1);
    store.signal("further", [ref]);
    play.emit();
  }
  // What was on show while something else was chosen counts a little against it.
  private passed(ref: string) {
    for (const s of this.stones) if (!s.gone && s.ref !== ref && !play.likes.has(s.ref) && this.near(s.ref, ref) < 0.3) play.seen.set(s.ref, (play.seen.get(s.ref) ?? 0) + 1);
  }

  // ---- frame ---------------------------------------------------------------------

  step(dt: number, rev: number): boolean {
    const p = this.press;
    if (p && !p.pulled && performance.now() - p.t > 260) {
      // Growing under the finger.
      p.held += dt;
      play.likes.set(p.ref, Math.min(3, (play.likes.get(p.ref) ?? 0.25) + HOLD * dt));
      if (performance.now() - this.planned > 70) this.rev = -1;
    }
    if (this.rev !== rev) {
      this.plan();
      this.planned = performance.now();
      this.rev = rev;
    }
    let busy = !!p;
    for (const s of this.stones) {
      if (s.size.step(dt, { stiffness: 70, damping: 0.95 }, 1)) busy = true;
      if (s.mark.step(dt, { stiffness: 380, damping: 0.62 }, 0.002)) busy = true;
      s.mark.to = play.likes.has(s.ref) ? 1 : 0;
      s.want = Math.max(0, s.size.x);
      if (p?.pulled && p.ref === s.ref) s.want *= clamp(1 - Math.hypot(p.dx, p.dy) / 130, 0.12, 1);
    }
    this.stones = this.stones.filter((s) => !(s.gone && (s.size.x < 40 || s.area === 0)));
    // The areas asked for always add up to the field.
    const total = this.stones.reduce((a, s) => a + s.want, 0) || 1;
    const k = (this.box.w * this.box.h) / total;
    for (const s of this.stones) s.want *= k;
    const off = relax(this.stones, this.box, 0.12, 0.42);
    if (off > 0.05 || busy) this.settle = Math.max(this.settle, 40);
    if (this.settle > 0) this.settle--;
    return busy || this.settle > 0;
  }

  draw(g: Painter) {
    const p = this.press;
    const late: Stone[] = [];
    for (const s of this.stones) {
      if (p?.pulled && p.ref === s.ref) late.push(s);
      else this.stone(g, s, 0, 0, 1);
    }
    g.flush();
    for (const s of late) {
      const d = Math.hypot(p!.dx, p!.dy);
      this.stone(g, s, p!.dx, p!.dy, d > 56 ? 0.55 : 1, Math.max(1, Math.sqrt(s.size.x / Math.max(60, s.area)) * 0.72));
    }
    g.flush();
  }

  private stone(g: Painter, s: Stone, dx: number, dy: number, alpha: number, scale = 1) {
    const n = s.poly.length / 2;
    if (n < 3 || s.area < 12) return;
    const side = Math.sqrt(s.area);
    soften(s.poly, Math.min(2.2, side * 0.08), Math.min(22, side * 0.3), this.outline);
    if (this.outline.length < 6) return;
    if (dx || dy || scale !== 1) {
      for (let i = 0; i < this.outline.length; i += 2) {
        this.outline[i] = s.cx + (this.outline[i] - s.cx) * scale + dx;
        this.outline[i + 1] = s.cy + (this.outline[i + 1] - s.cy) * scale + dy;
      }
    }
    // The image covers the stone, with its subject in the middle where it fits.
    let l = Infinity;
    let r = -Infinity;
    let t = Infinity;
    let b = -Infinity;
    for (let i = 0; i < this.outline.length; i += 2) {
      l = Math.min(l, this.outline[i]);
      r = Math.max(r, this.outline[i]);
      t = Math.min(t, this.outline[i + 1]);
      b = Math.max(b, this.outline[i + 1]);
    }
    const it = store.lib.get(s.ref);
    if (!it) return;
    const aspect = store.aspect(s.ref);
    const w = r - l;
    const h = b - t;
    const need = Math.max(h, w / aspect); // height of the whole image on screen
    s.zoom = s.zoom === 0 || s.zoom < need ? need : s.zoom + (need - s.zoom) * 0.12;
    const H = s.zoom;
    const W = H * aspect;
    const f = store.lib.lookOf(s.ref).frame;
    const u = clamp(f[0], w / 2 / W, 1 - w / 2 / W);
    const v = clamp(f[1], h / 2 / H, 1 - h / 2 / H);
    g.image(this.outline, { x: (l + r) / 2, y: (t + b) / 2, sx: 1 / W, sy: 1 / H, u, v }, s.ref, Math.max(W, H), { alpha });
    if (s.mark.x > 0.01) {
      // A small dot of the main colour says "yes" without covering the image.
      const d = this.dotOf(s);
      const disc = (r: number) => Array.from({ length: 40 }, (_, k) => (k % 2 ? d.y + dy + Math.sin(((k - 1) / 40) * 6.2832) * r : d.x + dx + Math.cos((k / 40) * 6.2832) * r));
      g.fill(disc(d.r * s.mark.x), [1, 1, 1], alpha);
      g.fill(disc(d.r * 0.62 * s.mark.x), [1, 0.22, 0.36], alpha);
    }
  }

  private dotOf(s: Stone) {
    const side = Math.sqrt(s.area);
    const r = Math.min(11, side * 0.13);
    // The lowest point of the stone straight under its middle.
    let low = s.cy;
    const p = s.poly;
    for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
      if (p[i] > s.cx !== p[j] > s.cx) low = Math.max(low, p[i + 1] + ((s.cx - p[i]) / (p[j] - p[i])) * (p[j + 1] - p[i + 1]));
    }
    return { x: s.cx, y: low - r - Math.min(14, side * 0.13), r };
  }
}

export function hash(s: string, k: number): number {
  let h = 2166136261 ^ (k * 7919);
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}
