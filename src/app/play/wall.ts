// Detail: point at a part of an image, and every image lights up where it has
// the same thing. A click gathers those parts: each image moves in on its own
// match. Two details together look for images that have both.

import { DETAIL_DIM, DETAIL_GRID, PARTS } from "@/lib/details";
import { Spring } from "../engine/spring";
import { store } from "../store";
import { clamp, lerp } from "../types";
import { roundRect, type Fit, type Painter } from "./paint";
import { play, type Detail } from "./state";
import type { Box } from "./cells";

const G = DETAIL_GRID;
const GLIDE = { stiffness: 120, damping: 0.92 };

interface Tile {
  ref: string;
  x: Spring;
  y: Spring;
  w: Spring;
  h: Spring;
  u: Spring; // middle of the crop
  v: Spring;
  s: Spring; // height of the crop as a share of the image
  wait: number;
}

export class Wall {
  private bytes = new Map<string, Int8Array>();
  private tiles: Tile[] = [];
  private box: Box = { x: 0, y: 0, w: 1, h: 1 };
  private live: Detail | null = null; // under the pointer
  private lightFor = "";
  private light = new Uint8Array(0);
  private dirty = true;
  dark = new Spring(0); // how far unlit parts have gone away
  private scroll = new Spring(0);
  private speed = 0;
  private length = 0;
  private key = "";
  private press: { x: number; y: number; s0: number; t: number; moved: boolean; look: boolean } | null = null;
  private loading = false;
  ready = false;
  private outline: number[] = [];
  // Per image: how well it matches, and where.
  private match = new Map<string, { score: number; at: [number, number][] }>();

  async load(changed: () => void) {
    if (this.ready || this.loading) return;
    this.loading = true;
    try {
      const res = await fetch("/details.bin");
      if (!res.ok) throw new Error(`Details: ${res.status}`);
      const all = new Int8Array(await res.arrayBuffer());
      const size = PARTS * DETAIL_DIM;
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

  resize(box: Box) {
    if (Math.abs(this.box.w - box.w) + Math.abs(this.box.h - box.h) + Math.abs(this.box.y - box.y) > 0.5) this.key = "";
    this.box = box;
  }

  // ---- comparing -------------------------------------------------------------------

  private vector(d: Detail): Float32Array | null {
    const b = this.of(d.ref);
    if (!b) return null;
    const fx = clamp(d.x * G - 0.5, 0, G - 1);
    const fy = clamp(d.y * G - 0.5, 0, G - 1);
    const x0 = Math.min(G - 2, Math.floor(fx));
    const y0 = Math.min(G - 2, Math.floor(fy));
    const u = fx - x0;
    const v = fy - y0;
    const out = new Float32Array(DETAIL_DIM);
    for (const [x, y, w] of [[x0, y0, (1 - u) * (1 - v)], [x0 + 1, y0, u * (1 - v)], [x0, y0 + 1, (1 - u) * v], [x0 + 1, y0 + 1, u * v]]) {
      const o = (y * G + x) * DETAIL_DIM;
      for (let k = 0; k < DETAIL_DIM; k++) out[k] += w * b[o + k];
    }
    let n = 0;
    for (const a of out) n += a * a;
    n = Math.sqrt(n) || 1;
    for (let k = 0; k < DETAIL_DIM; k++) out[k] /= n * 127;
    return out;
  }

  // The light map for some details, and with `places` also where they match.
  compare(details: Detail[], places: boolean) {
    const items = store.lib.items;
    const q = details.map((d) => this.vector(d)).filter((x): x is Float32Array => !!x);
    if (this.light.length !== items.length * PARTS) this.light = new Uint8Array(items.length * PARTS);
    const sims = new Float32Array(items.length * PARTS).fill(-1);
    if (places) this.match.clear();
    const one = new Float32Array(PARTS);
    for (const [j, v] of q.entries()) {
      items.forEach((it, i) => {
        const b = this.of(it.id);
        if (!b) return;
        let best = -2;
        let at = 0;
        for (let p = 0, o = 0; p < PARTS; p++, o += DETAIL_DIM) {
          let s = 0;
          for (let k = 0; k < DETAIL_DIM; k++) s += v[k] * b[o + k];
          one[p] = s;
          if (s > sims[i * PARTS + p]) sims[i * PARTS + p] = s;
        }
        if (!places) return;
        for (let y = 0; y < G; y++) {
          for (let x = 0; x < G; x++) {
            // A match is a small area, not one lucky part.
            let s = one[y * G + x] * 2;
            let n = 2;
            for (const [a, c] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
              if (a < 0 || c < 0 || a >= G || c >= G) continue;
              s += one[c * G + a];
              n++;
            }
            if (s / n > best) {
              best = s / n;
              at = y * G + x;
            }
          }
        }
        const d = details[j];
        const place: [number, number] = d.ref === it.id ? [d.x, d.y] : [((at % G) + 0.5) / G, (Math.floor(at / G) + 0.5) / G];
        const m = this.match.get(it.id) ?? { score: 0, at: [] };
        m.score += d.ref === it.id ? 2 : best;
        m.at.push(place);
        this.match.set(it.id, m);
      });
    }
    if (places) {
      // The Field knows about the details too.
      play.matches.clear();
      for (const [ref, m] of this.match) play.matches.set(ref, clamp((m.score / q.length - 0.45) / 0.4));
    }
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
    const lo = at(0.16);
    const hi = Math.max(lo + 0.08, at(0.006));
    for (let i = 0; i < sims.length; i++) this.light[i] = sims[i] <= -1 ? 0 : clamp((sims[i] - lo) / (hi - lo)) * 255;
    this.dirty = true;
  }

  // ---- layout ----------------------------------------------------------------------

  private layout() {
    const { w, h } = this.box;
    const items = store.lib.items;
    const by = new Map(this.tiles.map((t) => [t.ref, t]));
    const first = this.tiles.length === 0;
    const place = (ref: string, x: number, y: number, tw: number, th: number, u: number, v: number, s: number, k: number) => {
      let t = by.get(ref);
      if (!t) {
        t = { ref, x: new Spring(x), y: new Spring(first ? y + 60 : y), w: new Spring(tw), h: new Spring(th), u: new Spring(u), v: new Spring(v), s: new Spring(s), wait: 0 };
        this.tiles.push(t);
      }
      t.x.to = x; t.y.to = y; t.w.to = tw; t.h.to = th; t.u.to = u; t.v.to = v; t.s.to = s;
      t.wait = Math.min(k * 0.006, 0.24);
    };
    const gap = w < 600 ? 6 : 10;
    if (play.details.length === 0) {
      const cols = w < 600 ? 3 : clamp(Math.round(w / 168), 4, 12);
      const tw = (w - gap * (cols - 1)) / cols;
      const y = new Array(cols).fill(0);
      items.forEach((it, k) => {
        const c = y.indexOf(Math.min(...y));
        const th = tw / store.aspect(it.id);
        place(it.id, c * (tw + gap) + tw / 2, y[c] + th / 2, tw, th, 0.5, 0.5, 1, k);
        y[c] += th + gap;
      });
      this.length = Math.max(...y);
    } else {
      const cols = w < 600 ? 3 : clamp(Math.round(w / 176), 4, 10);
      const tw = (w - gap * (cols - 1)) / cols;
      const order = items.map((it) => it.id).sort((a, b) => (this.match.get(b)?.score ?? -9) - (this.match.get(a)?.score ?? -9));
      order.forEach((ref, k) => {
        const m = this.match.get(ref);
        const a = store.aspect(ref);
        const whole = Math.min(1, a); // the largest square, as a share of the height
        const xs = m?.at.map((p) => p[0]) ?? [0.5];
        const ys = m?.at.map((p) => p[1]) ?? [0.5];
        // With several details the crop holds all of them.
        const span = Math.max((Math.max(...xs) - Math.min(...xs)) * a, Math.max(...ys) - Math.min(...ys));
        const tight = Math.min(whole, span + 0.24);
        const s = lerp(whole, tight, play.close);
        const u = clamp((Math.max(...xs) + Math.min(...xs)) / 2, s / 2 / a, 1 - s / 2 / a);
        const v = clamp((Math.max(...ys) + Math.min(...ys)) / 2, s / 2, 1 - s / 2);
        place(ref, (k % cols) * (tw + gap) + tw / 2, Math.floor(k / cols) * (tw + gap) + tw / 2, tw, tw, u, v, s, k);
      });
      this.length = Math.ceil(order.length / cols) * (tw + gap);
    }
    const known = new Set(items.map((it) => it.id));
    this.tiles = this.tiles.filter((t) => known.has(t.ref));
    this.scroll.to = clamp(this.scroll.to, 0, Math.max(0, this.length - h));
  }

  // ---- fingers ---------------------------------------------------------------------

  // The part of an image under a point.
  at(x: number, y: number): Detail | null {
    if (y < 0) return null;
    const px = x - this.box.x;
    const py = y - this.box.y + this.scroll.x;
    for (const t of this.tiles) {
      const dx = px - t.x.x;
      const dy = py - t.y.x;
      if (Math.abs(dx) > t.w.x / 2 || Math.abs(dy) > t.h.x / 2) continue;
      const a = store.aspect(t.ref);
      return { ref: t.ref, x: clamp(t.u.x + ((dx / t.h.x) * t.s.x) / a), y: clamp(t.v.x + (dy / t.h.x) * t.s.x) };
    }
    return null;
  }
  hover(x: number, y: number) {
    this.live = this.press ? this.live : this.at(x, y);
  }
  leave() {
    if (!this.press) this.live = null;
  }
  down(x: number, y: number) {
    this.press = { x, y, s0: this.scroll.x, t: performance.now(), moved: false, look: false };
    this.speed = 0;
    this.scroll.jump(this.scroll.x);
  }
  move(x: number, y: number, dt: number) {
    const p = this.press;
    if (!p) return;
    if (p.look) {
      this.live = this.at(x, y);
      return;
    }
    if (!p.moved && Math.hypot(x - p.x, y - p.y) > 8) p.moved = true;
    if (!p.moved) return;
    const last = this.scroll.x;
    const max = Math.max(0, this.length - this.box.h);
    const want = p.s0 - (y - p.y);
    this.scroll.jump(want < 0 ? want * 0.35 : want > max ? max + (want - max) * 0.35 : want);
    this.speed = lerp(this.speed, (this.scroll.x - last) / Math.max(dt, 0.004), 0.4);
  }
  up(x: number, y: number) {
    const p = this.press;
    this.press = null;
    if (!p) return;
    if (p.moved && !p.look) {
      const max = Math.max(0, this.length - this.box.h);
      this.scroll.v = this.speed;
      this.scroll.to = clamp(this.scroll.x + this.speed * 0.32, 0, max);
      return;
    }
    const d = this.at(x, y);
    if (d) this.choose(d);
    if (p.look) this.live = null;
  }
  cancel() {
    this.press = null;
  }
  wheel(dy: number) {
    this.scroll.jump(clamp(this.scroll.x + dy, 0, Math.max(0, this.length - this.box.h)));
  }

  choose(d: Detail) {
    if (!this.of(d.ref)) return;
    play.details = [...play.details.slice(-2), d];
    this.live = null;
    this.scroll.to = 0;
    store.signal("look", [d.ref]);
    play.emit();
  }

  // ---- frame -----------------------------------------------------------------------

  step(dt: number, rev: number): boolean {
    const p = this.press;
    if (p && !p.moved && !p.look && performance.now() - p.t > 220) {
      p.look = true; // resting: the light follows the finger
      this.live = this.at(p.x, p.y);
    }
    const key = `${rev}|${this.box.w}|${this.box.h}|${store.lib.items.length}|${this.ready}`;
    if (key !== this.key) {
      this.key = key;
      if (play.details.length) this.compare(play.details, true);
      this.lightFor = JSON.stringify(play.details);
      this.layout();
    }
    // The light follows the pointer until something is chosen. From then on it
    // stays on the chosen details, or the page would change under the hand.
    const chosen = play.details.length > 0;
    const want = !chosen && this.live ? [this.live] : play.details;
    const id = JSON.stringify(want);
    if (id !== this.lightFor && want.length) {
      this.compare(want, false);
      this.lightFor = id;
    }
    // Close in on a detail, the crop itself says enough.
    this.dark.to = chosen ? 0.9 * (1 - play.close) ** 1.5 : this.live ? 1 : 0;
    let busy = !!p;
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
    }
    return busy;
  }

  draw(g: Painter, H: number) {
    if (this.dirty) {
      g.setLight(this.light, store.lib.items.length);
      this.dirty = false;
    }
    const { x: bx, y: by } = this.box;
    const lib = store.lib;
    for (const t of this.tiles) {
      const x = bx + t.x.x;
      const y = by + t.y.x - this.scroll.x;
      const w = t.w.x;
      const h = t.h.x;
      if (y + h / 2 < -20 || y - h / 2 > H + 20) continue;
      roundRect(x - w / 2, y - h / 2, w, h, Math.min(16, w * 0.13), this.outline);
      const a = store.aspect(t.ref);
      const fit: Fit = { x, y, u: t.u.x, v: t.v.x, sx: t.s.x / a / h, sy: t.s.x / h };
      g.image(this.outline, fit, t.ref, Math.max(w, h) / t.s.x, { light: this.of(t.ref) ? lib.indexOf(t.ref) : -1 });
    }
    g.flush();
  }

  // Where the pointer looks, for the ring that shows it.
  get looking() {
    return this.live;
  }
}
