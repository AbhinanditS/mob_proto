// What every drawing program works with: the sheet, the genes, the tone of a
// picture under any point of the sheet, inks, and a pen.

import { labToRgb, type ColourRead, type Lab } from "../colour";
import type { Look } from "../look";
import { clamp, lerp } from "../types";

export const W = 400;
export const H = 500;

// All numbers run from 0 to 1.
export const GENES = ["grain", "angle", "weight", "wave", "order", "round", "ground", "cutout", "zoom", "x", "y", "shift", "accent", "margin", "tone"] as const;
export type GeneKey = (typeof GENES)[number];
export type Genes = Record<GeneKey, number>;

// What a sketch needs to know about an image.
export interface Source {
  px: Uint8Array; // 128 × 128 RGBA, subject mask in alpha
  aspect: number;
  look: Look;
  colours: ColourRead;
  photo: CanvasImageSource | null;
  pw: number;
  ph: number;
  words: string[];
}

export interface Pen {
  fill(color: string): void;
  poly(points: number[]): void; // closed
  circle(x: number, y: number, r: number): void;
  text(s: string, x: number, y: number, size: number, bold: boolean): void;
  end(edge?: number, shadow?: number): void; // paint what was added
  inset(margin: number): void; // from here on draw smaller, inside a margin
}

export function random(seed: number) {
  let a = (seed * 4294967296) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const css = (lab: Lab) => `rgb(${labToRgb(lab).join(",")})`;
const N = 128;

// ---- reading the picture -------------------------------------------------------

export class Tone {
  private a = new Float32Array(N * N); // how much each point differs from the ground
  private w: number;
  private h: number;
  private cx: number;
  private cy: number;

  constructor(private s: Source, g: Genes) {
    const L = new Float32Array(N * N);
    for (let i = 0; i < N * N; i++) L[i] = (0.299 * s.px[i * 4] + 0.587 * s.px[i * 4 + 1] + 0.114 * s.px[i * 4 + 2]) / 255;
    // The ground is what the border is; ink goes where the picture is not that.
    const rim: number[] = [];
    for (let i = 0; i < N; i++) rim.push(L[i], L[(N - 1) * N + i], L[i * N], L[i * N + N - 1]);
    rim.sort((p, q) => p - q);
    const base = rim[rim.length >> 1];
    const flat = rim[Math.floor(rim.length * 0.85)] - rim[Math.floor(rim.length * 0.15)] < 0.22;
    // Without an even ground, dark is ink.
    const v = L.map((l) => (flat ? Math.abs(l - base) : 1 - l));
    const sorted = [...v].sort((p, q) => p - q);
    const lo = sorted[Math.floor(N * N * 0.03)];
    const hi = Math.max(lo + 0.12, sorted[Math.floor(N * N * 0.97)]);
    for (let i = 0; i < N * N; i++) {
      const m = s.px[i * 4 + 3] / 255;
      const t = clamp((v[i] - lo) / (hi - lo));
      this.a[i] = t * lerp(1, m, clamp(g.cutout * 1.6 - 0.5));
    }
    // The crop: from the whole picture to its subject, moved a little by x and y.
    const f = s.look.frame;
    const z = g.zoom;
    const fit = Math.max(1, (W / H) / s.aspect); // the whole image fills the sheet
    this.h = lerp(1 / fit, clamp(f[3] * 2.3, 0.26, 1) / Math.max(1, fit * 0.8), z);
    this.w = (this.h * (W / H)) / s.aspect;
    this.cx = lerp(0.5, f[0], clamp(z * 1.5)) + (g.x - 0.5) * 0.3 * (1 - this.w * 0.6);
    this.cy = lerp(0.5, f[1], clamp(z * 1.5)) + (g.y - 0.5) * 0.3 * (1 - this.h * 0.6);
    if (this.w <= 1) this.cx = clamp(this.cx, this.w / 2, 1 - this.w / 2);
    if (this.h <= 1) this.cy = clamp(this.cy, this.h / 2, 1 - this.h / 2);
  }
  // Where a point of the sheet is in the picture.
  uv(x: number, y: number): [number, number] {
    return [this.cx + (x / W - 0.5) * this.w, this.cy + (y / H - 0.5) * this.h];
  }
  get frame() {
    return { cx: this.cx, cy: this.cy, w: this.w, h: this.h };
  }
  at(x: number, y: number): number {
    let [u, v] = this.uv(x, y);
    if (u < 0) u = -u;
    if (u > 1) u = 2 - u;
    if (v < 0) v = -v;
    if (v > 1) v = 2 - v;
    const fx = clamp(u) * (N - 1);
    const fy = clamp(v) * (N - 1);
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const x1 = Math.min(N - 1, x0 + 1);
    const y1 = Math.min(N - 1, y0 + 1);
    const p = fx - x0;
    const q = fy - y0;
    const a = this.a;
    return (a[y0 * N + x0] * (1 - p) + a[y0 * N + x1] * p) * (1 - q) + (a[y1 * N + x0] * (1 - p) + a[y1 * N + x1] * p) * q;
  }
  mean(x: number, y: number, r: number): number {
    let s = 0;
    for (const [i, j] of [[-0.6, -0.6], [0.6, -0.6], [0, 0], [-0.6, 0.6], [0.6, 0.6]]) s += this.at(x + i * r, y + j * r);
    return s / 5;
  }
  // The point of the sheet over the middle of the subject.
  heart(): [number, number] {
    const f = this.s.look.frame;
    return [clamp(((f[0] - this.cx) / this.w + 0.5) * W, 60, W - 60), clamp(((f[1] - this.cy) / this.h + 0.5) * H, 60, H - 60)];
  }
}

export interface Inks {
  ground: Lab;
  ink: Lab;
  accent: Lab;
  mid: Lab;
}

// Three colours of a picture that can be told apart.
export function inksOf(c: ColourRead, ground: number): Inks {
  const s = c.swatches.map((q) => q.lab);
  const byL = [...s].sort((a, b) => a[0] - b[0]);
  const dark = byL[0];
  const light = byL[byL.length - 1];
  const vivid = [...s].sort((a, b) => Math.hypot(b[1], b[2]) - Math.hypot(a[1], a[2]))[0];
  let g: Lab = ground < 0.62 ? light : ground < 0.86 ? dark : vivid;
  if (ground < 0.62) g = [Math.max(g[0], 0.88), g[1] * 0.7, g[2] * 0.7];
  else if (ground < 0.86) g = [Math.min(g[0], 0.24), g[1], g[2]];
  const away = (x: Lab, by: number): Lab => (Math.abs(x[0] - g[0]) >= by ? x : [clamp(g[0] > 0.55 ? g[0] - by : g[0] + by, 0.08, 0.97), x[1], x[2]]);
  const ink = away(Math.abs(dark[0] - g[0]) > Math.abs(light[0] - g[0]) ? dark : light, 0.5);
  const accent = away(vivid === g ? ink : vivid, 0.24);
  const mid: Lab = [lerp(g[0], ink[0], 0.42), lerp(g[1], accent[1], 0.6), lerp(g[2], accent[2], 0.6)];
  return { ground: g, ink, accent, mid };
}

// Inks from several pictures at once, so that a whole page can share them:
// the lightest and the darkest tone for paper and ink, and the two strongest
// colours that differ from each other.
export function mixInks(list: ColourRead[], ground: "light" | "dark" | "vivid"): Inks {
  const all = list.flatMap((c) => c.swatches);
  const by = (f: (q: (typeof all)[number]) => number) => all.reduce((a, b) => (f(b) > f(a) ? b : a)).lab;
  const strong = (q: (typeof all)[number]) => Math.hypot(q.lab[1], q.lab[2]) * q.share ** 0.25 * (q.lab[0] > 0.25 && q.lab[0] < 0.92 ? 1 : 0.4);
  const light = by((q) => q.lab[0] - Math.hypot(q.lab[1], q.lab[2]) * 0.6);
  const dark = by((q) => -q.lab[0]);
  const vivid = by(strong);
  const hue = Math.atan2(vivid[2], vivid[1]);
  const second = by((q) => strong(q) * (1 - Math.cos(Math.atan2(q.lab[2], q.lab[1]) - hue)));
  const paper: Lab = [Math.max(light[0], 0.93), light[1] * 0.7, light[2] * 0.7];
  const night: Lab = [Math.min(dark[0], 0.2), dark[1] * 0.9, dark[2] * 0.9];
  const g: Lab = ground === "light" ? paper : ground === "dark" ? night : vivid;
  const away = (x: Lab, d: number): Lab => (Math.abs(x[0] - g[0]) >= d ? x : [clamp(g[0] > 0.55 ? g[0] - d : g[0] + d, 0.08, 0.97), x[1], x[2]]);
  const ink = away(g[0] > 0.55 ? night : paper, 0.5);
  const accent = away(ground === "vivid" ? second : vivid, 0.24);
  let mid = away(second, 0.13);
  // Two colours that look the same are one: use a step between instead.
  if (Math.hypot(mid[0] - accent[0], mid[1] - accent[1], mid[2] - accent[2]) < 0.08) mid = [lerp(g[0], accent[0], 0.45), lerp(g[1], accent[1], 0.5), lerp(g[2], accent[2], 0.5)];
  return { ground: g, ink, accent, mid };
}

export type Draw = (pen: Pen, t: Tone, g: Genes, c: Inks, r: () => number, words: string[]) => void;

// A band of changing width along a path, as one closed outline.
export function ribbon(pen: Pen, xs: number[], ys: number[], half: number[]) {
  const n = xs.length;
  if (n < 2) return;
  const left: number[] = [];
  const right: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1);
    const b = Math.min(n - 1, i + 1);
    const dx = xs[b] - xs[a];
    const dy = ys[b] - ys[a];
    const l = Math.hypot(dx, dy) || 1;
    left.push(xs[i] - (dy / l) * half[i], ys[i] + (dx / l) * half[i]);
    right.push(xs[i] + (dy / l) * half[i], ys[i] - (dx / l) * half[i]);
  }
  for (let i = n - 1; i >= 0; i--) left.push(right[i * 2], right[i * 2 + 1]);
  pen.poly(left);
}

export const curve = (a: number, weight: number) => clamp(a) ** lerp(1.5, 0.6, weight);

export const arc = (x: number, y: number, rad: number, a0: number, a1: number, out: number[]) => {
  const n = Math.max(4, Math.ceil((Math.abs(a1 - a0) * Math.sqrt(rad)) * 1.6));
  for (let i = 0; i <= n; i++) out.push(x + Math.cos(lerp(a0, a1, i / n)) * rad, y + Math.sin(lerp(a0, a1, i / n)) * rad);
};

// From the ground over the middle and the accent to the ink.
export function ramp(c: Inks, at: number): Lab {
  const path = [c.ground, c.mid, c.accent, c.ink];
  const x = clamp(at) * 3;
  const a = path[Math.min(3, Math.floor(x))];
  const b = path[Math.min(3, Math.floor(x) + 1)];
  return [lerp(a[0], b[0], x % 1), lerp(a[1], b[1], x % 1), lerp(a[2], b[2], x % 1)];
}

// The tone on a grid of points, `s` apart.
export interface Grid {
  f: Float32Array<ArrayBufferLike>;
  cw: number;
  ch: number;
  s: number;
}
export function field(t: Tone, s: number, soften = 0): Grid {
  const cw = Math.round(W / s);
  const ch = Math.round(H / s);
  const f = new Float32Array((cw + 1) * (ch + 1));
  for (let y = 0; y <= ch; y++) for (let x = 0; x <= cw; x++) f[y * (cw + 1) + x] = t.at(x * s, y * s);
  const g: Grid = { f, cw, ch, s };
  for (let k = 0; k < soften; k++) g.f = blur(g, 1);
  return g;
}

// A box blur in two passes; the edge repeats.
export function blur({ f, cw, ch }: Grid, r: number): Float32Array {
  const w = cw + 1;
  const h = ch + 1;
  const a = new Float32Array(f.length);
  const b = new Float32Array(f.length);
  const n = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    let s = 0;
    for (let x = -r; x <= r; x++) s += f[y * w + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      a[y * w + x] = s / n;
      s += f[y * w + Math.min(w - 1, x + r + 1)] - f[y * w + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let y = -r; y <= r; y++) s += a[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      b[y * w + x] = s / n;
      s += a[Math.min(h - 1, y + r + 1) * w + x] - a[Math.max(0, y - r) * w + x];
    }
  }
  return b;
}

// The area where a grid is above a level, as outlines with clean edges.
export function fillAbove(pen: Pen, { f, cw, ch, s }: Grid, lvl: number) {
  for (let y = 0; y < ch; y++) {
    let run = -1;
    for (let x = 0; x <= cw; x++) {
      const v = x < cw ? [f[y * (cw + 1) + x], f[y * (cw + 1) + x + 1], f[(y + 1) * (cw + 1) + x + 1], f[(y + 1) * (cw + 1) + x]] : [-9, -9, -9, -9];
      const full = x < cw && v[0] >= lvl && v[1] >= lvl && v[2] >= lvl && v[3] >= lvl;
      if (full && run < 0) run = x;
      if (!full && run >= 0) {
        pen.poly([run * s, y * s - 0.4, x * s, y * s - 0.4, x * s, (y + 1) * s + 0.4, run * s, (y + 1) * s + 0.4]);
        run = -1;
      }
      if (full || x === cw || v.every((q) => q < lvl)) continue;
      // A cell on the edge: the part of it above the level.
      const px = [x, x + 1, x + 1, x];
      const py = [y, y, y + 1, y + 1];
      const out: number[] = [];
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4;
        if (v[i] >= lvl) out.push(px[i] * s, py[i] * s);
        if (v[i] >= lvl !== v[j] >= lvl) {
          const m = (lvl - v[i]) / (v[j] - v[i]);
          out.push(lerp(px[i], px[j], m) * s, lerp(py[i], py[j], m) * s);
        }
      }
      if (out.length >= 6) pen.poly(out);
    }
  }
}

export type Ctx = CanvasRenderingContext2D;

// The photo so that the sheet point (x, y) shows what the crop has there.
export function lay(ctx: Ctx, s: Source, t: Tone, dx = 0, dy = 0, zoom = 1, ax = W / 2, ay = H / 2) {
  if (!s.photo) return;
  const f = t.frame;
  const w = (W / f.w) * zoom;
  const h = (H / f.h) * zoom;
  const x = W / 2 - f.cx * (W / f.w);
  const y = H / 2 - f.cy * (H / f.h);
  ctx.drawImage(s.photo, ax + (x - ax) * zoom + dx, ay + (y - ay) * zoom + dy, w, h);
}
