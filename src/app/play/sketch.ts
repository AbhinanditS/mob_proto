// Small drawing programs. Each one takes a picture apart and puts it together
// by a rule: lines, dots, tiles, rings, currents, words, layers of paper, a
// weave of two photos, turned discs, a joiner, shards. What it does is set by a
// list of numbers, its genes, so sketches can be crossed and changed.
// No image model: every mark is computed, and the drawn ones are vectors.

import { labToRgb, type ColourRead, type Lab } from "../colour";
import type { Look } from "../look";
import { clamp, lerp } from "../types";
import { cut, site } from "./cells";

export const W = 400;
export const H = 500;

export const DRAWN = ["lines", "dots", "tiles", "rings", "flow", "words", "paper"] as const;
export const PHOTO = ["weave", "discs", "joiner", "shards"] as const;
export const RULES = [...DRAWN, ...PHOTO];
export type Rule = (typeof RULES)[number];

// All numbers run from 0 to 1.
export const GENES = ["grain", "angle", "weight", "wave", "order", "round", "ground", "cutout", "zoom", "x", "y", "shift", "accent"] as const;
export type GeneKey = (typeof GENES)[number];

export interface Sketch {
  id: string;
  rule: Rule;
  form: string; // the image that is drawn
  other: string; // the second photo, for rules that use two
  tint: string; // the image the colours come from
  n: Record<GeneKey, number>;
  seed: number;
  parents: string[];
}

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

const css = (lab: Lab) => `rgb(${labToRgb(lab).join(",")})`;
const N = 128;

// ---- reading the picture -------------------------------------------------------

class Tone {
  private a = new Float32Array(N * N); // how much each point differs from the ground
  private w: number;
  private h: number;
  private cx: number;
  private cy: number;

  constructor(private s: Source, g: Record<GeneKey, number>) {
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

// ---- the rules ---------------------------------------------------------------------

type Draw = (pen: Pen, t: Tone, g: Record<GeneKey, number>, c: Inks, r: () => number, words: string[]) => void;

// A band of changing width along a path, as one closed outline.
function ribbon(pen: Pen, xs: number[], ys: number[], half: number[]) {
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

const curve = (a: number, weight: number) => clamp(a) ** lerp(1.5, 0.6, weight);

const lines: Draw = (pen, t, g, c, r) => {
  const p = lerp(17, 5.2, g.grain);
  const a = g.angle * Math.PI;
  const dx = Math.cos(a);
  const dy = Math.sin(a);
  const R = Math.hypot(W, H) / 2 + p;
  const every = g.accent > 0.45 ? Math.round(lerp(9, 3, g.accent)) : 0;
  for (const pass of every ? [0, 1] : [0]) {
    pen.fill(css(pass ? c.accent : c.ink));
    let k = 0;
    for (let o = -R; o <= R; o += p, k++) {
      if (every && (k % every === 0 ? 1 : 0) !== pass) continue;
      let xs: number[] = [];
      let ys: number[] = [];
      let hs: number[] = [];
      const flush = () => {
        ribbon(pen, xs, ys, hs);
        xs = [];
        ys = [];
        hs = [];
      };
      for (let s = -R; s <= R; s += 3.2) {
        const x = W / 2 + dx * s - dy * o;
        const y = H / 2 + dy * s + dx * o;
        if (x < -20 || y < -20 || x > W + 20 || y > H + 20) continue;
        const v = t.at(x, y);
        const h = p * 0.5 * (0.05 + 0.92 * curve(v, g.weight));
        const w = g.wave * p * 3.4 * (v - 0.3) * (g.wave > 0.25 ? 1 : 0);
        if (h < p * 0.045) {
          flush();
          continue;
        }
        xs.push(x - dy * w);
        ys.push(y + dx * w);
        hs.push(h);
      }
      flush();
    }
    pen.end();
  }
  r();
};

const dots: Draw = (pen, t, g, c, r) => {
  const p = lerp(26, 6.4, g.grain);
  const a = g.angle * Math.PI * 0.5;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const R = Math.hypot(W, H) / 2 + p;
  const stagger = g.shift > 0.5;
  const sides = g.round > 0.6 ? 0 : g.round > 0.3 ? 8 : 4;
  const marks: [number, number, number][][] = [[], []];
  let row = 0;
  for (let y = -R; y <= R; y += p * (stagger ? 0.866 : 1), row++) {
    for (let x = -R + (stagger && row % 2 ? p / 2 : 0); x <= R; x += p) {
      const j = (1 - g.order) * p * 0.8 * (g.order < 0.35 ? 1 : 0);
      const px = W / 2 + x * cos - y * sin + (r() - 0.5) * j;
      const py = H / 2 + x * sin + y * cos + (r() - 0.5) * j;
      if (px < -p || py < -p || px > W + p || py > H + p) continue;
      const v = t.mean(px, py, p * 0.45);
      const q = p * 0.53 * Math.sqrt(curve(v, g.weight));
      if (q > 0.35) marks[g.accent > 0.4 && r() < (g.accent - 0.3) * 0.4 ? 1 : 0].push([px, py, q]);
    }
  }
  marks.forEach((list, k) => {
    pen.fill(css(k ? c.accent : c.ink));
    for (const [x, y, q] of list) {
      if (!sides) pen.circle(x, y, q);
      else {
        const pts: number[] = [];
        const turn = a + Math.PI / sides;
        const s = q * (sides === 4 ? 1.3 : 1.05);
        for (let i = 0; i < sides; i++) pts.push(x + Math.cos(turn + (i / sides) * Math.PI * 2) * s, y + Math.sin(turn + (i / sides) * Math.PI * 2) * s);
        pen.poly(pts);
      }
    }
    pen.end();
  });
};

const arc = (x: number, y: number, rad: number, a0: number, a1: number, out: number[]) => {
  const n = Math.max(4, Math.ceil((Math.abs(a1 - a0) * Math.sqrt(rad)) * 1.6));
  for (let i = 0; i <= n; i++) out.push(x + Math.cos(lerp(a0, a1, i / n)) * rad, y + Math.sin(lerp(a0, a1, i / n)) * rad);
};

// Squares that split where there is something to see. Each one holds the simple
// shape that comes closest to what is under it.
const tiles: Draw = (pen, t, g, c, r) => {
  const small = g.grain > 0.66 ? 12.5 : g.grain > 0.3 ? 25 : 50;
  const steps = [c.ground, c.mid, c.accent, c.ink];
  const out: Record<number, { sq: number[][]; sh: number[][] }> = {};
  const add = (k: number, kind: "sq" | "sh", p: number[]) => ((out[k] ??= { sq: [], sh: [] })[kind].push(p));
  const level = (v: number) => (v < 0.16 ? 0 : v < 0.4 ? 1 : v < lerp(0.92, 0.6, g.accent) ? 2 : 3);
  const visit = (x: number, y: number, s: number) => {
    const q = [[0.25, 0.25], [0.75, 0.25], [0.75, 0.75], [0.25, 0.75]].map(([u, v]) => t.mean(x + u * s, y + v * s, s * 0.24));
    const m = (q[0] + q[1] + q[2] + q[3]) / 4;
    const spread = Math.max(...q) - Math.min(...q);
    if (s > small && (s > 50 || spread > lerp(0.34, 0.13, g.weight))) {
      for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) visit(x + (u * s) / 2, y + (v * s) / 2, s / 2);
      return;
    }
    const most = q.indexOf(Math.max(...q));
    const base = level(spread > 0.1 ? Math.min(...q) : m);
    const top = level(spread > 0.1 ? Math.max(...q) : m);
    add(base, "sq", [x, y, x + s, y, x + s, y + s, x, y + s]);
    const p: number[] = [];
    if (top !== base) {
      // The corner with the most ink carries the shape.
      const cx = x + (most === 1 || most === 2 ? s : 0);
      const cy = y + (most > 1 ? s : 0);
      const a0 = [0, Math.PI / 2, Math.PI, -Math.PI / 2][most];
      if (g.round > 0.34) {
        p.push(cx, cy);
        arc(cx, cy, s, a0, a0 + Math.PI / 2, p);
      } else p.push(cx, cy, cx + Math.cos(a0) * s, cy + Math.sin(a0) * s, cx + Math.cos(a0 + Math.PI / 2) * s, cy + Math.sin(a0 + Math.PI / 2) * s);
      add(top, "sh", p);
    } else if (r() < lerp(0.1, 0.5, 1 - g.order) && s <= 50) {
      if (g.round > 0.34) arc(x + s / 2, y + s / 2, s * 0.32, 0, Math.PI * 2, p);
      else p.push(x + s / 2, y + s * 0.16, x + s * 0.84, y + s / 2, x + s / 2, y + s * 0.84, x + s * 0.16, y + s / 2);
      add(base === 0 ? 1 : base - 1, "sh", p);
    }
  };
  for (let y = 0; y < H; y += 100) for (let x = 0; x < W; x += 100) visit(x, y, 100);
  for (const kind of ["sq", "sh"] as const) {
    for (const k of [0, 1, 2, 3]) {
      if (!out[k]?.[kind].length) continue;
      pen.fill(css(steps[k]));
      for (const p of out[k][kind]) pen.poly(p);
      pen.end(1.1);
    }
  }
};

const rings: Draw = (pen, t, g, c) => {
  const p = lerp(17, 5.4, g.grain);
  const [hx, hy] = t.heart();
  const x0 = lerp(W / 2, hx, g.shift);
  const y0 = lerp(H / 2, hy, g.shift);
  const R = Math.hypot(Math.max(x0, W - x0), Math.max(y0, H - y0));
  const spiral = g.order < 0.4;
  const every = g.accent > 0.5 ? 4 : 0;
  for (const pass of every ? [0, 1] : [0]) {
    pen.fill(css(pass ? c.accent : c.ink));
    let k = 0;
    for (let q = p * 0.5; q < R; q += p, k++) {
      if (every && (k % every === 0 ? 1 : 0) !== pass) continue;
      const n = Math.max(16, Math.ceil((q * Math.PI * 2) / 3.4));
      let xs: number[] = [];
      let ys: number[] = [];
      let hs: number[] = [];
      const flush = () => {
        ribbon(pen, xs, ys, hs);
        xs = [];
        ys = [];
        hs = [];
      };
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * Math.PI * 2;
        const rad = q + (spiral ? (i / n) * p : 0);
        let x = x0 + Math.cos(a) * rad;
        let y = y0 + Math.sin(a) * rad;
        const v = t.at(x, y);
        const w = g.wave > 0.3 ? g.wave * p * 2.2 * (v - 0.3) : 0;
        x += Math.cos(a) * w;
        y += Math.sin(a) * w;
        const h = p * 0.5 * (0.05 + 0.92 * curve(v, g.weight));
        if (h < p * 0.045 || x < -12 || y < -12 || x > W + 12 || y > H + 12) {
          flush();
          continue;
        }
        xs.push(x);
        ys.push(y);
        hs.push(h);
      }
      flush();
    }
    pen.end();
  }
};

// Strokes that run along the shapes, as an engraver would cut them.
const flow: Draw = (pen, t, g, c, r) => {
  const p = lerp(11, 4.6, g.grain);
  const cw = Math.ceil(W / p);
  const ch = Math.ceil(H / p);
  const taken = new Uint8Array(cw * ch);
  const turn = (g.angle - 0.5) * 1.2;
  const e = 7;
  const dir = (x: number, y: number): [number, number, number] => {
    const gx = t.at(x + e, y) - t.at(x - e, y);
    const gy = t.at(x, y + e) - t.at(x, y - e);
    const m = Math.hypot(gx, gy);
    // Where nothing leads, a slow swell does.
    const swell = Math.sin(x * 0.011 + g.wave * 5) + Math.cos(y * 0.009 + g.shift * 5);
    const bx = Math.cos(swell + g.angle * 3);
    const by = Math.sin(swell + g.angle * 3);
    const k = clamp(m * 5);
    let ux = -gy;
    let uy = gx;
    if (ux * bx + uy * by < 0) {
      ux = -ux;
      uy = -uy;
    }
    const l = m || 1;
    const vx = lerp(bx, ux / l, k);
    const vy = lerp(by, uy / l, k);
    const q = Math.hypot(vx, vy) || 1;
    const co = Math.cos(turn);
    const si = Math.sin(turn);
    return [(vx * co - vy * si) / q, (vx * si + vy * co) / q, k];
  };
  const seeds: [number, number][] = [];
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) seeds.push([(x + r()) * p, (y + r()) * p]);
  for (let i = seeds.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [seeds[i], seeds[j]] = [seeds[j], seeds[i]];
  }
  const cell = (x: number, y: number) => (x < 0 || y < 0 || x >= W || y >= H ? -1 : Math.floor(y / p) * cw + Math.floor(x / p));
  const reach = Math.round(lerp(8, 46, g.order));
  const two = g.accent > 0.45;
  const later: [number[], number[], number[]][] = [];
  pen.fill(css(c.ink));
  for (const [sx, sy] of seeds) {
    const k0 = cell(sx, sy);
    if (k0 < 0 || taken[k0]) continue;
    const xs: number[] = [];
    const ys: number[] = [];
    const mine: number[] = [];
    for (const way of [-1, 1]) {
      let x = sx;
      let y = sy;
      let px = 0;
      let py = 0;
      for (let i = 0; i < reach; i++) {
        let [ux, uy] = dir(x, y);
        ux *= way;
        uy *= way;
        if (i && ux * px + uy * py < 0) {
          ux = -ux;
          uy = -uy;
        }
        px = ux;
        py = uy;
        const nx = x + ux * p * 0.62;
        const ny = y + uy * p * 0.62;
        const k = cell(nx, ny);
        if (k < 0 || (taken[k] && !mine.includes(k))) break;
        if (!mine.includes(k)) {
          mine.push(k);
          taken[k] = 1;
        }
        x = nx;
        y = ny;
        if (way < 0) {
          xs.unshift(x);
          ys.unshift(y);
        } else {
          xs.push(x);
          ys.push(y);
        }
      }
      if (way < 0) {
        xs.push(sx);
        ys.push(sy);
      }
    }
    taken[k0] = 1;
    if (xs.length < 4) continue;
    const n = xs.length - 1;
    const hs = xs.map((x, i) => p * 0.5 * (0.06 + 0.98 * curve(t.at(x, ys[i]), g.weight)) * Math.min(1, Math.min(i, n - i) / 2.2 + 0.08));
    if (Math.max(...hs) < 0.32) continue;
    if (two && r() < (g.accent - 0.35) * 0.7) later.push([xs, ys, hs]);
    else ribbon(pen, xs, ys, hs);
  }
  pen.end();
  if (later.length) {
    pen.fill(css(c.accent));
    for (const [x, y, h] of later) ribbon(pen, x, y, h);
    pen.end();
  }
};

const letters: Draw = (pen, t, g, c, r, words) => {
  const p = lerp(26, 9.5, g.grain);
  const text = `${words.join(" ")} `.toUpperCase();
  const across = p * 0.72;
  let k = Math.floor(r() * text.length);
  const last: [string, number, number, number][] = [];
  pen.fill(css(c.ink));
  for (let y = p * 0.5; y < H + p; y += p) {
    for (let x = across * 0.5; x < W + across; x += across) {
      const v = curve(t.mean(x, y, p * 0.4), g.weight);
      const ch = text[k++ % text.length];
      if (ch === " " || v < 0.07) continue;
      const s = p * (g.order > 0.5 ? 0.3 + v * 1.02 : v > 0.42 ? 1.06 : 0.62);
      if (g.accent > 0.5 && r() < 0.12) last.push([ch, x, y, s]);
      else pen.text(ch, x, y, s, g.weight > 0.4);
    }
  }
  pen.end();
  if (last.length) {
    pen.fill(css(c.accent));
    for (const [ch, x, y, s] of last) pen.text(ch, x, y, s, g.weight > 0.4);
    pen.end();
  }
};

// Sheets of coloured paper, cut along lines of equal tone and laid on each other.
const paper: Draw = (pen, t, g, c) => {
  const n = Math.round(lerp(3, 8, g.grain));
  const s = 5;
  const cw = W / s;
  const ch = H / s;
  let f = new Float32Array((cw + 1) * (ch + 1));
  for (let y = 0; y <= ch; y++) for (let x = 0; x <= cw; x++) f[y * (cw + 1) + x] = t.at(x * s, y * s);
  for (let pass = 0; pass < Math.round(lerp(1, 7, g.round)); pass++) {
    const q = new Float32Array(f.length);
    for (let y = 0; y <= ch; y++) {
      for (let x = 0; x <= cw; x++) {
        let a = 0;
        for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) a += f[clamp(y + v, 0, ch) * (cw + 1) + clamp(x + u, 0, cw)];
        q[y * (cw + 1) + x] = a / 9;
      }
    }
    f = q;
  }
  const path = [c.ground, c.mid, c.accent, c.ink];
  for (let k = 0; k < n; k++) {
    const lvl = ((k + 0.7) / (n + 0.4)) ** lerp(1.3, 0.8, g.weight);
    const at = ((k + 1) / n) * 3;
    const a = path[Math.min(3, Math.floor(at))];
    const b = path[Math.min(3, Math.floor(at) + 1)];
    pen.fill(css([lerp(a[0], b[0], at % 1), lerp(a[1], b[1], at % 1), lerp(a[2], b[2], at % 1)]));
    for (let y = 0; y < ch; y++) {
      let run = -1;
      for (let x = 0; x <= cw; x++) {
        const v = x < cw ? [f[y * (cw + 1) + x], f[y * (cw + 1) + x + 1], f[(y + 1) * (cw + 1) + x + 1], f[(y + 1) * (cw + 1) + x]] : [0, 0, 0, 0];
        const full = x < cw && v.every((q) => q >= lvl);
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
    pen.end(0.6, g.shift > 0.3 ? 9 : 0);
  }
};

const PROGRAMS: Record<(typeof DRAWN)[number], Draw> = { lines, dots, tiles, rings, flow, words: letters, paper };

// Draw with a pen: canvas or SVG.
export function drawMarks(pen: Pen, s: Sketch, form: Source, tint: Source): Inks {
  const c = inksOf(tint.colours, s.n.ground);
  pen.fill(css(c.ground));
  pen.poly([0, 0, W, 0, W, H, 0, H]);
  pen.end();
  PROGRAMS[s.rule as (typeof DRAWN)[number]](pen, new Tone(form, s.n), s.n, c, random(s.seed), form.words.length ? form.words : ["river"]);
  return c;
}

// ---- photos ----------------------------------------------------------------------------

type Ctx = CanvasRenderingContext2D;

// The photo so that the sheet point (x, y) shows what the crop has there.
function lay(ctx: Ctx, s: Source, t: Tone, dx = 0, dy = 0, zoom = 1, ax = W / 2, ay = H / 2) {
  if (!s.photo) return;
  const f = t.frame;
  const w = (W / f.w) * zoom;
  const h = (H / f.h) * zoom;
  const x = W / 2 - f.cx * (W / f.w);
  const y = H / 2 - f.cy * (H / f.h);
  ctx.drawImage(s.photo, ax + (x - ax) * zoom + dx, ay + (y - ay) * zoom + dy, w, h);
}

export function drawPhoto(ctx: Ctx, s: Sketch, a: Source, b: Source, tint: Source) {
  const g = s.n;
  const r = random(s.seed);
  const c = inksOf(tint.colours, g.ground);
  const ta = new Tone(a, g);
  const tb = new Tone(b, { ...g, x: 1 - g.x, zoom: g.zoom * 0.8 });
  ctx.fillStyle = css(c.ground);
  ctx.fillRect(0, 0, W, H);
  const clip = (path: () => void, draw: () => void) => {
    ctx.save();
    ctx.beginPath();
    path();
    ctx.clip();
    draw();
    ctx.restore();
  };
  if (s.rule === "weave") {
    // Upright strips of one photo, level strips of the other, over and under.
    const n = Math.round(lerp(4, 11, g.grain));
    const w = W / n;
    const m = Math.round(H / w);
    const h = H / m;
    const float = g.order > 0.6 ? 1 : g.order > 0.3 ? 2 : 3; // plain weave or twill
    for (let j = 0; j < m; j++) {
      for (let i = 0; i < n; i++) {
        const over = float === 1 ? (i + j) % 2 === 0 : (i + j) % (float + 1) !== 0;
        const x = i * w;
        const y = j * h;
        clip(() => ctx.rect(x, y, w + 0.4, h + 0.4), () => {
          lay(ctx, over ? a : b, over ? ta : tb, over ? 0 : (g.shift - 0.5) * w * 1.4, over ? (g.shift - 0.5) * h * 1.4 : 0);
          // The strip that goes under is in the shade of its neighbours.
          const q = over ? ctx.createLinearGradient(0, y, 0, y + h) : ctx.createLinearGradient(x, 0, x + w, 0);
          for (const [at, al] of [[0, 0.34], [0.16, 0.04], [0.5, 0], [0.84, 0.04], [1, 0.34]]) q.addColorStop(at, `rgba(0,0,0,${al * lerp(0.4, 1.15, g.weight)})`);
          ctx.fillStyle = q;
          ctx.fillRect(x, y, w + 0.4, h + 0.4);
        });
      }
    }
  } else if (s.rule === "discs") {
    // Rings cut from the photo, each one turned a little further.
    const [hx, hy] = ta.heart();
    const x = lerp(W / 2, hx, g.order);
    const y = lerp(H / 2, hy, g.order);
    lay(ctx, a, ta);
    const n = Math.round(lerp(3, 15, g.grain));
    const R = lerp(150, 330, g.weight);
    const turn = (g.shift - 0.5) * 1.5;
    for (let k = n - 1; k >= 0; k--) {
      const q = ((k + 1) / n) * R;
      const two = g.accent > 0.4 && k % 2 === 1;
      ctx.save();
      ctx.beginPath();
      if (g.round > 0.25) ctx.arc(x, y, q, 0, Math.PI * 2);
      else {
        ctx.translate(x, y);
        ctx.rotate(g.angle * Math.PI * 0.5);
        ctx.rect(-q, -q, q * 2, q * 2);
        ctx.rotate(-g.angle * Math.PI * 0.5);
        ctx.translate(-x, -y);
      }
      ctx.shadowColor = "rgba(0,0,0,0.38)";
      ctx.shadowBlur = 10 * (ctx.getTransform().a || 1);
      ctx.shadowOffsetY = 2;
      ctx.fillStyle = "#000";
      ctx.fill();
      ctx.shadowColor = "transparent";
      ctx.clip();
      ctx.translate(x, y);
      ctx.rotate(turn * (n - k));
      ctx.translate(-x, -y);
      lay(ctx, two ? b : a, two ? tb : ta, 0, 0, 1 + 0.06 * (n - k) * g.wave, x, y);
      ctx.restore();
    }
  } else if (s.rule === "joiner") {
    // Many prints of one scene, each taken from a slightly different place.
    const n = Math.round(lerp(3, 8, g.grain));
    const w = W / (n - 0.2);
    const m = Math.ceil(H / (w * 1.25)) + 1;
    const h = w * 1.25;
    const list: [number, number][] = [];
    for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) list.push([i, j]);
    list.sort(() => r() - 0.5);
    for (const [i, j] of list) {
      const two = r() < (g.accent - 0.35) * 0.7;
      const x = (i + 0.4) * w + (r() - 0.5) * w * 0.4 * (1 - g.order);
      const y = (j + 0.35) * h + (r() - 0.5) * h * 0.4 * (1 - g.order);
      const zoom = lerp(1, 0.82 + r() * 0.75, clamp(g.wave + 0.2));
      const dx = (r() - 0.5) * w * 0.7 * g.shift;
      const dy = (r() - 0.5) * h * 0.5 * g.shift;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate((r() - 0.5) * 0.26 * (1 - g.order));
      const e = g.round > 0.4 ? 2.6 : 0;
      ctx.shadowColor = "rgba(0,0,0,0.3)";
      ctx.shadowBlur = 7 * (Math.abs(ctx.getTransform().a) || 1);
      ctx.fillStyle = "#fbfbf9";
      ctx.fillRect(-w * 0.54 - e, -h * 0.54 - e, w * 1.08 + e * 2, h * 1.08 + e * 2);
      ctx.shadowColor = "transparent";
      ctx.beginPath();
      ctx.rect(-w * 0.54, -h * 0.54, w * 1.08, h * 1.08);
      ctx.clip();
      ctx.translate(-x, -y);
      lay(ctx, two ? b : a, two ? tb : ta, dx, dy, zoom, x, y);
      ctx.restore();
    }
  } else {
    // Broken into stones; the second photo fills some of them.
    const n = Math.round(lerp(12, 90, g.grain));
    const sites = Array.from({ length: n }, (_, k) => site(k, r() * W, r() * H));
    for (let k = 0; k < Math.round(g.order * 6); k++) {
      cut(sites, { x: 0, y: 0, w: W, h: H });
      for (const q of sites) {
        q.x = q.cx;
        q.y = q.cy;
      }
    }
    cut(sites, { x: 0, y: 0, w: W, h: H });
    const gap = lerp(0, 3.4, g.weight);
    for (const q of sites) {
      const two = tb && (g.cutout > 0.5 ? ta.at(q.cx, q.cy) < 0.3 : r() < g.accent * 0.75);
      const p = q.poly;
      clip(() => {
        for (let i = 0; i < p.length; i += 2) {
          const l = Math.hypot(p[i] - q.cx, p[i + 1] - q.cy) || 1;
          const k = Math.max(0, l - gap) / l;
          ctx.lineTo(q.cx + (p[i] - q.cx) * k, q.cy + (p[i + 1] - q.cy) * k);
        }
        ctx.closePath();
      }, () => {
        ctx.translate(q.cx, q.cy);
        ctx.rotate((r() - 0.5) * 1.1 * g.shift);
        ctx.translate(-q.cx, -q.cy);
        lay(ctx, two ? b : a, two ? tb : ta, 0, 0, 1 + r() * 0.5 * g.wave, q.cx, q.cy);
      });
    }
  }
}

export const isPhoto = (r: Rule) => (PHOTO as readonly string[]).includes(r);

// ---- pens ------------------------------------------------------------------------------

export class CanvasPen implements Pen {
  private path = new Path2D();
  private color = "#000";
  private words: [string, number, number, number, boolean][] = [];
  constructor(private ctx: Ctx, private scale: number) {}
  fill(color: string) {
    this.color = color;
  }
  poly(p: number[]) {
    this.path.moveTo(p[0], p[1]);
    for (let i = 2; i < p.length; i += 2) this.path.lineTo(p[i], p[i + 1]);
    this.path.closePath();
  }
  circle(x: number, y: number, r: number) {
    this.path.moveTo(x + r, y);
    this.path.arc(x, y, r, 0, Math.PI * 2);
  }
  text(...a: [string, number, number, number, boolean]) {
    this.words.push(a);
  }
  end(edge = 0, shadow = 0) {
    const { ctx } = this;
    ctx.fillStyle = this.color;
    ctx.save();
    if (shadow) {
      ctx.shadowColor = "rgba(0,0,0,0.34)";
      ctx.shadowBlur = shadow * this.scale;
      ctx.shadowOffsetY = shadow * 0.35 * this.scale;
    }
    ctx.fill(this.path);
    ctx.restore();
    if (edge) {
      // Shapes that touch would show a thin gap between them.
      ctx.strokeStyle = this.color;
      ctx.lineWidth = edge;
      ctx.stroke(this.path);
    }
    if (this.words.length) {
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      let font = "";
      for (const [s, x, y, size, bold] of this.words.sort((p, q) => p[3] - q[3])) {
        const f = `${bold ? 700 : 500} ${Math.round(size * 4) / 4}px ui-monospace, "SF Mono", Menlo, monospace`;
        if (f !== font) ctx.font = font = f;
        ctx.fillText(s, x, y);
      }
      this.words = [];
    }
    this.path = new Path2D();
  }
}

export class SvgPen implements Pen {
  private parts: string[] = [];
  private d: string[] = [];
  private t: string[] = [];
  private color = "#000";
  fill(color: string) {
    this.color = color;
  }
  poly(p: number[]) {
    const n = (v: number) => +v.toFixed(2);
    this.d.push(`M${n(p[0])} ${n(p[1])}L${p.slice(2).map(n).join(" ")}Z`);
  }
  circle(x: number, y: number, r: number) {
    const q = +r.toFixed(2);
    this.d.push(`M${(x - r).toFixed(2)} ${y.toFixed(2)}a${q} ${q} 0 1 0 ${(2 * r).toFixed(2)} 0a${q} ${q} 0 1 0 ${(-2 * r).toFixed(2)} 0Z`);
  }
  text(s: string, x: number, y: number, size: number, bold: boolean) {
    const safe = s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
    this.t.push(`<text x="${x.toFixed(1)}" y="${(y + size * 0.35).toFixed(1)}" font-size="${size.toFixed(1)}"${bold ? ' font-weight="700"' : ""}>${safe}</text>`);
  }
  end(edge = 0) {
    if (this.d.length) this.parts.push(`<path fill="${this.color}"${edge ? ` stroke="${this.color}" stroke-width="${edge}"` : ""} d="${this.d.join("")}"/>`);
    if (this.t.length) this.parts.push(`<g fill="${this.color}" font-family="ui-monospace, Menlo, monospace" text-anchor="middle">${this.t.join("")}</g>`);
    this.d = [];
    this.t = [];
  }
  toString() {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W * 4}" height="${H * 4}">${this.parts.join("")}</svg>`;
  }
}
