// More programs that draw with ink. Each one is a known way to turn a picture
// into marks, set by the same genes as the others.

import { clamp, lerp } from "../types";
import { arc, blur, css, curve, field, fillAbove, H, ramp, ribbon, W, type Draw, type Grid, type Pen } from "./tone";

const line = (pen: Pen, x0: number, y0: number, x1: number, y1: number, w: number) => {
  const l = Math.hypot(x1 - x0, y1 - y0) || 1;
  const nx = (-(y1 - y0) / l) * w * 0.5;
  const ny = ((x1 - x0) / l) * w * 0.5;
  pen.poly([x0 + nx, y0 + ny, x1 + nx, y1 + ny, x1 - nx, y1 - ny, x0 - nx, y0 - ny]);
};

// Rows of hills: every row hides what is behind it.
const ridges: Draw = (pen, t, g, c) => {
  const n = Math.round(lerp(20, 78, g.grain));
  const step = (H * 1.02) / n;
  const high = step * lerp(1.2, 7.5, g.wave);
  const every = g.accent > 0.5 ? Math.round(lerp(8, 3, g.accent)) : 0;
  for (let k = 0; k < n; k++) {
    const y0 = (k + 0.9) * step;
    const xs: number[] = [];
    const ys: number[] = [];
    for (let x = -4; x <= W + 4; x += 3) {
      const edge = g.round > 0.5 ? Math.sin(clamp(x / W) * Math.PI) ** 0.6 : 1;
      xs.push(x);
      ys.push(y0 - high * t.mean(x, y0, 3) * edge);
    }
    pen.fill(css(c.ground));
    pen.poly([...xs.flatMap((x, i) => [x, ys[i]]), W + 4, y0 + step, -4, y0 + step]);
    pen.end();
    pen.fill(css(every && k % every === 0 ? c.accent : c.ink));
    ribbon(pen, xs, ys, xs.map((x, i) => step * 0.5 * lerp(0.09, 0.42, g.weight) * (0.35 + 0.9 * t.at(x, ys[i] + high * 0.2))));
    pen.end();
  }
};

// Layers of straight strokes, one more for every step darker.
const hatch: Draw = (pen, t, g, c, r) => {
  const p = lerp(11, 4.2, g.grain);
  const layers = Math.round(lerp(3, 6, g.weight));
  const w = p * lerp(0.13, 0.3, g.weight);
  const turn = lerp(0.35, 1.05, g.shift);
  const R = Math.hypot(W, H) / 2;
  for (let k = 0; k < layers; k++) {
    const a = g.angle * Math.PI + k * turn;
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    const lvl = ((k + 0.45) / layers) ** 0.9;
    pen.fill(css(k === layers - 1 && g.accent > 0.4 ? c.accent : c.ink));
    for (let o = -R; o <= R; o += p) {
      let from: [number, number] | null = null;
      const j = (r() - 0.5) * p * (1 - g.order) * 0.8;
      for (let s = -R; s <= R + 4; s += 4) {
        const x = W / 2 + dx * s - dy * (o + j);
        const y = H / 2 + dy * s + dx * (o + j);
        const on = s <= R && x > -8 && y > -8 && x < W + 8 && y < H + 8 && t.at(x, y) > lvl;
        if (on && !from) from = [x, y];
        if (!on && from) {
          const q = (r() - 0.5) * p * (1 - g.order);
          line(pen, from[0], from[1], x + q * dx, y + q * dy, w);
          from = null;
        }
      }
    }
    pen.end();
  }
};

// Large pixels in four inks. What one pixel gets wrong, its neighbours correct.
const pixels: Draw = (pen, t, g, c) => {
  const n = Math.round(lerp(26, 104, g.grain));
  const s = W / n;
  const m = Math.ceil(H / s);
  const v = new Float32Array(n * m);
  for (let y = 0; y < m; y++) for (let x = 0; x < n; x++) v[y * n + x] = curve(t.at((x + 0.5) * s, (y + 0.5) * s), g.weight);
  const steps = g.accent > 0.35 ? 3 : 1;
  const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  const out = new Uint8Array(n * m);
  for (let y = 0; y < m; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      if (g.order > 0.5) {
        out[i] = clamp(Math.floor(v[i] * steps + (bayer[(y % 4) * 4 + (x % 4)] + 0.5) / 16), 0, steps);
        continue;
      }
      const q = clamp(Math.round(v[i] * steps), 0, steps);
      out[i] = q;
      const e = (v[i] - q / steps) / 8;
      for (const [u, w] of [[1, 0], [2, 0], [-1, 1], [0, 1], [1, 1], [0, 2]]) if (x + u >= 0 && x + u < n && y + w < m) v[(y + w) * n + x + u] += e;
    }
  }
  const inks = steps === 1 ? [c.ground, c.ink] : [c.ground, c.mid, c.accent, c.ink];
  for (let k = 1; k <= steps; k++) {
    pen.fill(css(inks[k]));
    for (let y = 0; y < m; y++) {
      for (let x = 0; x < n; x++) {
        if (out[y * n + x] !== k) continue;
        if (g.round > 0.66) {
          pen.circle((x + 0.5) * s, (y + 0.5) * s, s * 0.47);
          continue;
        }
        const from = x;
        const gap = g.round > 0.33 ? s * 0.1 : -0.15;
        if (gap < 0) while (x + 1 < n && out[y * n + x + 1] === k) x++;
        pen.poly([from * s + gap, y * s + gap, (x + 1) * s - gap, y * s + gap, (x + 1) * s - gap, (y + 1) * s - gap, from * s + gap, (y + 1) * s - gap]);
      }
    }
    pen.end();
  }
};

// Two quarter turns in every square make one long winding path.
const maze: Draw = (pen, t, g, c, r) => {
  const n = Math.round(lerp(9, 34, g.grain));
  const s = W / n;
  const m = Math.ceil(H / s);
  const later: [number, number, number][] = [];
  const draw = (x: number, y: number, a: number) => {
    const xs: number[] = [];
    const ys: number[] = [];
    if (g.round > 0.35) {
      const p: number[] = [];
      arc(x, y, s / 2, a, a + Math.PI / 2, p);
      for (let i = 0; i < p.length; i += 2) {
        xs.push(p[i]);
        ys.push(p[i + 1]);
      }
    } else {
      xs.push(x + (Math.cos(a) * s) / 2, x + (Math.cos(a + Math.PI / 2) * s) / 2);
      ys.push(y + (Math.sin(a) * s) / 2, y + (Math.sin(a + Math.PI / 2) * s) / 2);
    }
    ribbon(pen, xs, ys, xs.map((q, i) => s * 0.5 * lerp(0.06, 0.94, curve(t.at(q, ys[i]), g.weight))));
  };
  pen.fill(css(c.ink));
  for (let y = 0; y < m; y++) {
    for (let x = 0; x < n; x++) {
      const turn = g.order > 0.75 ? (x + y) % 2 === 0 : r() < 0.5;
      const two = g.accent > 0.45 && r() < (g.accent - 0.35) * 0.5;
      const list: [number, number, number][] = turn ? [[x * s, y * s, 0], [(x + 1) * s, (y + 1) * s, Math.PI]] : [[(x + 1) * s, y * s, Math.PI / 2], [x * s, (y + 1) * s, -Math.PI / 2]];
      for (const q of list) if (two) later.push(q);
        else draw(...q);
    }
  }
  pen.end();
  if (later.length) {
    pen.fill(css(c.accent));
    for (const q of later) draw(...q);
    pen.end();
  }
};

// Circles that fill the sheet without touching, large where little happens.
const bubbles: Draw = (pen, t, g, c, r) => {
  const big = lerp(46, 13, g.grain);
  const small = lerp(3.4, 1.3, g.grain);
  const cell = 24;
  const cw = Math.ceil(W / cell);
  const ch = Math.ceil(H / cell);
  const near: [number, number, number][][] = Array.from({ length: cw * ch }, () => []);
  const out: [number, number, number, number][] = [];
  const reach = Math.ceil((big * 2) / cell) + 1;
  for (let k = 0; k < 7000 && out.length < 1700; k++) {
    const x = r() * W;
    const y = r() * H;
    const v = t.at(x, y);
    const edge = Math.abs(t.at(x + 5, y) - t.at(x - 5, y)) + Math.abs(t.at(x, y + 5) - t.at(x, y - 5));
    let q = lerp(big, small * 2, clamp(edge * 2.6 + (1 - k / 7000) * 0 + (k / 7000) * 0.7));
    const gx = Math.floor(x / cell);
    const gy = Math.floor(y / cell);
    for (let j = Math.max(0, gy - reach); j <= Math.min(ch - 1, gy + reach) && q >= small; j++) {
      for (let i = Math.max(0, gx - reach); i <= Math.min(cw - 1, gx + reach); i++) for (const p of near[j * cw + i]) q = Math.min(q, Math.hypot(p[0] - x, p[1] - y) - p[2] - 0.7);
    }
    if (q < small) continue;
    near[gy * cw + gx].push([x, y, q]);
    out.push([x, y, q, curve(v, g.weight)]);
  }
  const hollow = g.shift > 0.62;
  const steps = 6;
  for (let k = 1; k <= steps; k++) {
    pen.fill(css(ramp(c, k / steps)));
    for (const [x, y, q, v] of out) {
      if (Math.min(steps, Math.floor(v * steps + 0.55)) !== k) continue;
      if (!hollow) pen.circle(x, y, q);
      else {
        const p: number[] = [];
        arc(x, y, q - q * 0.12, 0, Math.PI * 2, p);
        ribbon(pen, p.filter((_, i) => i % 2 === 0), p.filter((_, i) => i % 2 === 1), p.filter((_, i) => i % 2 === 0).map(() => q * 0.12 + 0.3));
      }
    }
    pen.end();
  }
};

// One thread between nails around the picture. Every turn goes where the most
// is still missing.
const threads: Draw = (pen, t, g, c, r) => {
  const n = Math.round(lerp(120, 220, g.order));
  const nails: [number, number][] = [];
  for (let k = 0; k < n; k++) {
    const q = k / n;
    if (g.round > 0.4) nails.push([W / 2 + Math.cos(q * Math.PI * 2) * (W / 2 - 6), H / 2 + Math.sin(q * Math.PI * 2) * (g.round > 0.7 ? W / 2 - 6 : H / 2 - 6)]);
    else {
      const l = q * 2 * (W + H - 24);
      const w = W - 12;
      const h = H - 12;
      nails.push(l < w ? [6 + l, 6] : l < w + h ? [W - 6, 6 + l - w] : l < 2 * w + h ? [W - 6 - (l - w - h), H - 6] : [6, H - 6 - (l - 2 * w - h)]);
    }
  }
  const f = field(t, 4);
  const cw = f.cw + 1;
  const left = Float32Array.from(f.f, (v) => curve(v, g.weight));
  const count = Math.round(lerp(900, 2700, g.grain));
  const dark = lerp(0.2, 0.085, g.grain);
  const cell = (a: [number, number], b: [number, number], q: number) => Math.round((a[1] + (b[1] - a[1]) * q) / 4) * cw + Math.round((a[0] + (b[0] - a[0]) * q) / 4);
  let at = Math.floor(r() * n);
  let before = -1;
  const parts: [number, number][][] = [[], []];
  for (let k = 0; k < count; k++) {
    let best = -1;
    let most = 0.05;
    for (let j = 0; j < n; j++) {
      const d = Math.abs(j - at);
      if (Math.min(d, n - d) < n * 0.07 || j === before) continue;
      let s = 0;
      for (let q = 1; q < 34; q++) s += left[cell(nails[at], nails[j], q / 34)];
      if (s / 33 > most) {
        most = s / 33;
        best = j;
      }
    }
    if (best < 0) break;
    for (let q = 0; q <= 120; q++) {
      const i = cell(nails[at], nails[best], q / 120);
      left[i] -= dark * 0.62;
      if (left[i] < -0.25) left[i] = -0.25;
    }
    parts[g.accent > 0.4 && k < count * (g.accent - 0.3) * 0.8 ? 1 : 0].push([at, best]);
    before = at;
    at = best;
  }
  [c.ink, c.accent].forEach((ink, k) => {
    if (!parts[k].length) return;
    pen.fill(css(ink));
    for (const [a, b] of parts[k]) line(pen, ...nails[a], ...nails[b], lerp(0.7, 0.34, g.grain));
    pen.end();
  });
};

// Triangles between points that gather where the picture changes.
const facets: Draw = (pen, t, g, c, r) => {
  const n = Math.round(lerp(90, 640, g.grain));
  const pts: [number, number][] = [[-9, -9], [W + 9, -9], [W + 9, H + 9], [-9, H + 9]];
  for (let k = 1; k < 9; k++) pts.push([(k / 9) * W, -8], [(k / 9) * W, H + 8], [-8, (k / 9) * H], [W + 8, (k / 9) * H]);
  for (let k = 0; k < n * 40 && pts.length < n; k++) {
    const x = r() * W;
    const y = r() * H;
    const e = Math.hypot(t.at(x + 4, y) - t.at(x - 4, y), t.at(x, y + 4) - t.at(x, y - 4));
    if (r() < lerp(0.03, 0.3, 1 - g.order) + e * 1.6) pts.push([x, y]);
  }
  const tri = triangles(pts);
  const steps = 10;
  const by: number[][][] = Array.from({ length: steps + 1 }, () => []);
  const gap = g.shift > 0.6 ? 0.9 : 0;
  for (const [a, b, d] of tri) {
    const p = [pts[a], pts[b], pts[d]];
    const x = (p[0][0] + p[1][0] + p[2][0]) / 3;
    const y = (p[0][1] + p[1][1] + p[2][1]) / 3;
    const v = curve((t.at(x, y) * 2 + p.reduce((s, q) => s + t.at((q[0] + x) / 2, (q[1] + y) / 2), 0)) / 5, g.weight);
    // A little different from its neighbour, as if light fell on it.
    const lit = ((Math.atan2(p[1][1] - p[0][1], p[1][0] - p[0][0]) + Math.PI) / (Math.PI * 2) - 0.5) * 0.16;
    by[Math.round(clamp(v + lit) * steps)].push(p.flatMap(([u, w]) => (gap ? [u + ((x - u) / (Math.hypot(x - u, y - w) || 1)) * gap, w + ((y - w) / (Math.hypot(x - u, y - w) || 1)) * gap] : [u, w])));
  }
  by.forEach((list, k) => {
    if (!list.length) return;
    pen.fill(css(ramp(c, k / steps)));
    for (const p of list) pen.poly(p);
    pen.end(gap ? 0 : 0.7);
  });
};

// Delaunay triangles, by adding one point after the other.
export function triangles(pts: [number, number][]): [number, number, number][] {
  const n = pts.length;
  const all: [number, number][] = [...pts, [-4000, -4000], [4400, -4000], [200, 6000]];
  type Tri = { v: [number, number, number]; x: number; y: number; r: number };
  const make = (a: number, b: number, c: number): Tri | null => {
    const [ax, ay] = all[a];
    const [bx, by] = all[b];
    const [cx, cy] = all[c];
    const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
    if (Math.abs(d) < 1e-9) return null;
    const x = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d;
    const y = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d;
    return { v: [a, b, c], x, y, r: (ax - x) ** 2 + (ay - y) ** 2 };
  };
  let list: Tri[] = [make(n, n + 1, n + 2)!];
  for (let i = 0; i < n; i++) {
    const [x, y] = all[i];
    const edges = new Map<string, [number, number]>();
    const keep: Tri[] = [];
    for (const q of list) {
      if ((x - q.x) ** 2 + (y - q.y) ** 2 >= q.r) {
        keep.push(q);
        continue;
      }
      for (const [a, b] of [[q.v[0], q.v[1]], [q.v[1], q.v[2]], [q.v[2], q.v[0]]]) {
        const k = a < b ? `${a},${b}` : `${b},${a}`;
        if (edges.has(k)) edges.delete(k);
        else edges.set(k, [a, b]);
      }
    }
    list = keep;
    for (const [a, b] of edges.values()) {
      const q = make(a, b, i);
      if (q) list.push(q);
    }
  }
  return list.filter((q) => q.v.every((v) => v < n)).map((q) => q.v);
}

// Stripes that grow by themselves, as on a zebra or a fingerprint. The tone of
// the picture decides how thick they become.
const growth: Draw = (pen, t, g, c, r) => {
  const s = W / Math.round(lerp(84, 134, g.grain));
  const tone = field(t, s, 1);
  const n = tone.f.length;
  const v: Grid = { ...tone, f: Float32Array.from({ length: n }, () => r()) };
  const near = 2;
  const wide = Math.round(lerp(4, 6, g.wave));
  const passes = Math.round(lerp(8, 20, g.order));
  for (let k = 0; k < passes; k++) {
    const a = blur({ ...v, f: blur(v, near) }, 1);
    const b = blur({ ...v, f: blur(v, wide) }, 2);
    const f = new Float32Array(n);
    for (let i = 0; i < n; i++) f[i] = clamp(0.5 + (a[i] - b[i]) * 9 + (tone.f[i] - 0.45) * lerp(0.5, 1.5, g.weight));
    v.f = f;
  }
  // Thick where the picture is dark, thin where it is light.
  const push = lerp(0.2, 0.62, g.weight);
  v.f = blur(v, 1).map((x, i) => x + (tone.f[i] - 0.42) * push);
  pen.fill(css(c.ink));
  fillAbove(pen, v, 0.5);
  pen.end();
  if (g.accent > 0.45) {
    // The thickest places get a second colour inside.
    const q = { ...v, f: blur({ ...v, f: blur(v, 2) }, 2) };
    pen.fill(css(c.accent));
    fillAbove(pen, q, lerp(0.86, 0.66, g.accent));
    pen.end();
  }
};

// Lines of equal tone, as on a map.
const contour: Draw = (pen, t, g, c) => {
  const f = field(t, 4, Math.round(lerp(1, 9, g.round)));
  const n = Math.round(lerp(5, 26, g.grain));
  const w = lerp(0.5, 2.1, g.weight);
  const cw = f.cw + 1;
  for (let k = 0; k < n; k++) {
    const lvl = (k + 0.5) / n;
    const main = k % 5 === 2;
    pen.fill(css(main && g.accent > 0.3 ? c.accent : c.ink));
    for (let y = 0; y < f.ch; y++) {
      for (let x = 0; x < f.cw; x++) {
        const v = [f.f[y * cw + x], f.f[y * cw + x + 1], f.f[(y + 1) * cw + x + 1], f.f[(y + 1) * cw + x]];
        const px = [x, x + 1, x + 1, x];
        const py = [y, y, y + 1, y + 1];
        const hit: number[] = [];
        for (let i = 0; i < 4; i++) {
          const j = (i + 1) % 4;
          if (v[i] >= lvl === v[j] >= lvl) continue;
          const m = (lvl - v[i]) / (v[j] - v[i]);
          hit.push(lerp(px[i], px[j], m) * f.s, lerp(py[i], py[j], m) * f.s);
        }
        for (let i = 0; i + 3 < hit.length; i += 4) {
          const dx = hit[i + 2] - hit[i];
          const dy = hit[i + 3] - hit[i + 1];
          const l = Math.hypot(dx, dy) || 1;
          const o = Math.min(0.4, w * 0.25) / l; // over the joint, so that no gap shows
          line(pen, hit[i] - dx * o, hit[i + 1] - dy * o, hit[i + 2] + dx * o, hit[i + 3] + dy * o, main ? w * 1.8 : w);
        }
      }
    }
    pen.end();
  }
};

// Points that keep a distance, closer where it is darker.
function scatter(t: Parameters<Draw>[1], r: () => number, far: number, close: number, weight: number, tries: number): [number, number, number][] {
  const cell = far;
  const cw = Math.ceil(W / cell);
  const ch = Math.ceil(H / cell);
  const near: [number, number][][] = Array.from({ length: cw * ch }, () => []);
  const out: [number, number, number][] = [];
  for (let k = 0; k < tries; k++) {
    const x = r() * W;
    const y = r() * H;
    const v = curve(t.at(x, y), weight);
    if (v < 0.05 && r() > 0.08) continue;
    const q = lerp(far, close, Math.sqrt(v));
    const gx = Math.floor(x / cell);
    const gy = Math.floor(y / cell);
    let ok = true;
    for (let j = Math.max(0, gy - 1); j <= Math.min(ch - 1, gy + 1) && ok; j++) {
      for (let i = Math.max(0, gx - 1); i <= Math.min(cw - 1, gx + 1) && ok; i++) for (const p of near[j * cw + i]) if ((p[0] - x) ** 2 + (p[1] - y) ** 2 < q * q) { ok = false; break; }
    }
    if (!ok) continue;
    near[gy * cw + gx].push([x, y]);
    out.push([x, y, v]);
  }
  return out;
}

const stipple: Draw = (pen, t, g, c, r) => {
  const close = lerp(5, 2.3, g.grain);
  const pts = scatter(t, r, close * 5, close, 0.75, 42000);
  const q = close * lerp(0.34, 0.66, g.weight);
  for (const two of [false, true]) {
    pen.fill(css(two ? c.accent : c.ink));
    for (const [x, y, v] of pts) if (two === (g.accent > 0.4 && v > lerp(1.05, 0.5, g.accent))) pen.circle(x, y, q * (g.order > 0.5 ? 1 : lerp(0.5, 1.25, v)));
    pen.end();
  }
};

// One line that visits every point once.
const scribble: Draw = (pen, t, g, c, r) => {
  const close = lerp(12, 5.6, g.grain);
  const pts = scatter(t, r, close * 4, close, g.weight, 9000).filter((p) => p[2] > 0.08);
  if (pts.length < 8) return;
  const left = new Set(pts.map((_, i) => i));
  let at = 0;
  const path: [number, number, number][] = [];
  while (left.size) {
    left.delete(at);
    path.push(pts[at]);
    let best = -1;
    let least = Infinity;
    for (const j of left) {
      const d = (pts[j][0] - pts[at][0]) ** 2 + (pts[j][1] - pts[at][1]) ** 2;
      if (d < least) {
        least = d;
        best = j;
      }
    }
    if (best < 0) break;
    at = best;
  }
  const w = close * lerp(0.1, 0.34, g.weight);
  let xs: number[] = [];
  let ys: number[] = [];
  let hs: number[] = [];
  const flush = () => {
    ribbon(pen, xs, ys, hs);
    xs = [];
    ys = [];
    hs = [];
  };
  pen.fill(css(c.ink));
  const soft = lerp(0.15, 0.5, g.round);
  for (let i = 0; i + 1 < path.length; i++) {
    const [p0, p1, p2, p3] = [path[Math.max(0, i - 1)], path[i], path[i + 1], path[Math.min(path.length - 1, i + 2)]];
    // A long way with nothing on it would cross the picture: lift the pen.
    if (Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) > close * 9 && g.wave < 0.7) {
      flush();
      continue;
    }
    for (let k = 0; k < 6; k++) {
      const u = k / 6;
      const u2 = u * u;
      const u3 = u2 * u;
      const f = (a: number, b: number, d: number, e: number) => b + soft * ((d - a) * (u - 2 * u2 + u3) + (e - b) * (u3 - u2)) + (d - b) * (3 * u2 - 2 * u3);
      xs.push(f(p0[0], p1[0], p2[0], p3[0]));
      ys.push(f(p0[1], p1[1], p2[1], p3[1]));
      hs.push(w * lerp(0.6, 1.5, lerp(p1[2], p2[2], u)));
    }
  }
  flush();
  pen.end();
};

export const marks = { ridges, hatch, pixels, maze, bubbles, threads, facets, growth, contour, stipple, scribble };
