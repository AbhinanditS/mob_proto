// Parts of images and how alike they are. A part is a region: a middle and a
// radius. It is compared as an arrangement of nine points, at several sizes, so
// that a ring matches a ring and not only something round and shiny.

import { DETAIL_DIM, DETAIL_GRID, PARTS } from "@/lib/details";
import { clamp } from "../types";

// Local copies: an imported name can be a slow lookup in the inner loops.
const G: number = DETAIL_GRID;
const D: number = DETAIL_DIM;
const P: number = PARTS;

export interface Spot {
  ref: string;
  x: number; // 0..1 in the image
  y: number;
  r: number; // radius as a share of the image height
}

export interface Match {
  x: number;
  y: number;
  r: number;
  score: number;
}

// How well every place of every image fits a spot, and at which size.
export interface Fit {
  score: Float32Array; // images × P, -1..1
  scale: Uint8Array; // index into SCALES
}

export interface Board {
  ids: string[];
  aspect: number[];
  bytes: (Int8Array | undefined)[]; // P × D each
}

export const SCALES = [0.62, 1, 1.6];
const STEP = 0.62; // from the middle to the outer points, in radii
const MIDDLE = 2.2; // the middle counts for more

// The vector at a point between the grid points, as a unit vector.
export function vectorAt(b: Int8Array, x: number, y: number, out = new Float32Array(D)): Float32Array {
  const fx = clamp(x * G - 0.5, 0, G - 1.001);
  const fy = clamp(y * G - 0.5, 0, G - 1.001);
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const u = fx - x0;
  const v = fy - y0;
  out.fill(0);
  for (const [px, py, w] of [[x0, y0, (1 - u) * (1 - v)], [x0 + 1, y0, u * (1 - v)], [x0, y0 + 1, (1 - u) * v], [x0 + 1, y0 + 1, u * v]]) {
    const o = (py * G + px) * D;
    for (let k = 0; k < D; k++) out[k] += w * b[o + k];
  }
  let n = 0;
  for (let k = 0; k < D; k++) n += out[k] * out[k];
  n = Math.sqrt(n) || 1;
  for (let k = 0; k < D; k++) out[k] /= n;
  return out;
}

const OFFSETS: [number, number][] = [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1], [-0.75, -0.75], [0.75, -0.75], [-0.75, 0.75], [0.75, 0.75]];

const EDGE = 0.15;

// sum[x, y] += w · (from[x + ox, y + oy] − EDGE), where that is in the image.
function addShifted(sum: Float32Array, from: Float32Array, start: number, w: number, ox: number, oy: number) {
  const y1 = Math.min(G, G - oy);
  const x0 = Math.max(0, -ox);
  const x1 = Math.min(G, G - ox);
  for (let y = Math.max(0, -oy); y < y1; y++) {
    const a = y * G;
    const b = start + (y + oy) * G + ox;
    for (let x = x0; x < x1; x++) sum[a + x] += w * (from[b + x] - EDGE);
  }
}

export function compare(spot: Spot, board: Board): Fit | null {
  const at = board.ids.indexOf(spot.ref);
  const own = board.bytes[at];
  if (!own) return null;
  const n = board.ids.length;
  const score = new Float32Array(n * P).fill(-1);
  const scale = new Uint8Array(n * P).fill(1);
  // Points that fall outside the image say nothing.
  const points = OFFSETS.map(([dx, dy], k) => ({ dx: dx * STEP, dy: dy * STEP, w: k ? 1 : MIDDLE }))
    .filter((p) => {
      const x = spot.x + (p.dx * spot.r) / board.aspect[at];
      const y = spot.y + p.dy * spot.r;
      return x > -0.01 && x < 1.01 && y > -0.01 && y < 1.01;
    });
  const m = points.length;
  const want = new Float32Array(m * D);
  points.forEach((p, k) => want.set(vectorAt(own, spot.x + (p.dx * spot.r) / board.aspect[at], spot.y + p.dy * spot.r).map((v) => v / 127), k * D));
  const w = Float32Array.from(points, (p) => p.w);
  const all = w.reduce((a, b) => a + b, 0);
  const one = new Float32Array(m * P);
  const dx = Float32Array.from(points, (p) => p.dx);
  const dy = Float32Array.from(points, (p) => p.dy);
  const sum = new Float32Array(P);
  for (let i = 0; i < n; i++) {
    const b = board.bytes[i];
    if (!b) continue;
    for (let k = 0; k < m; k++) {
      const v = k * D;
      for (let p = 0, o = 0; p < P; p++) {
        let s = 0;
        for (let d = 0; d < D; d++) s += want[v + d] * b[o++];
        one[k * P + p] = s;
      }
    }
    for (let q = 0; q < SCALES.length; q++) {
      // Over the edge the picture is cut off, which is worse than a likeness and
      // better than a contradiction. So every point starts from there.
      sum.fill(EDGE * all);
      for (let k = 0; k < m; k++) addShifted(sum, one, k * P, w[k], Math.round(((dx[k] * spot.r * SCALES[q]) / board.aspect[i]) * G), Math.round(dy[k] * spot.r * SCALES[q] * G));
      const less = q === 1 ? 0 : 0.012; // the same size is a little better
      for (let p = 0, j = i * P; p < P; p++, j++) {
        const t = sum[p] / all - less;
        if (t > score[j]) {
          score[j] = t;
          scale[j] = q;
        }
      }
    }
  }
  return { score, scale };
}

export interface Part {
  id: string;
  name: string; // own words, or empty
  yes: Spot[];
  no: Spot[];
  kept?: boolean; // one of someone's details; before that it is only being looked at
  off?: boolean; // left out while details are combined
}

// Several examples of the same thing, and examples of what it is not. Between
// the best and the mean example: one good likeness is enough, but a place that
// is like all of them is better.
export function blend(yes: Fit[], no: Fit[]): Fit {
  const n = yes[0].score.length;
  const score = new Float32Array(n);
  const scale = new Uint8Array(n);
  for (let j = 0; j < n; j++) {
    let best = -1;
    let sum = 0;
    let q = 1;
    for (const f of yes) {
      sum += f.score[j];
      if (f.score[j] > best) {
        best = f.score[j];
        q = f.scale[j];
      }
    }
    let bad = -1;
    for (const f of no) bad = Math.max(bad, f.score[j]);
    const good = 0.6 * best + 0.4 * (sum / yes.length);
    // Closer to a "no" than to a "yes" is out; near to both is pushed down.
    score[j] = good - (no.length ? 0.9 * Math.max(0, bad - good + 0.1) + 0.25 * Math.max(0, bad - 0.45) : 0);
    scale[j] = q;
  }
  return { score, scale };
}

// The best place in one image, between the grid points.
export function bestIn(f: Fit, i: number, radius: number): Match {
  const o = i * P;
  let at = 0;
  for (let p = 1; p < P; p++) if (f.score[o + p] > f.score[o + at]) at = p;
  const x = at % G;
  const y = Math.floor(at / G);
  const top = f.score[o + at];
  // Pull the middle toward neighbours that fit nearly as well.
  let sx = 0;
  let sy = 0;
  let sw = 0;
  for (let v = -1; v <= 1; v++) {
    for (let u = -1; u <= 1; u++) {
      if (x + u < 0 || y + v < 0 || x + u >= G || y + v >= G) continue;
      const w = Math.exp((f.score[o + (y + v) * G + x + u] - top) * 24);
      sx += w * (x + u);
      sy += w * (y + v);
      sw += w;
    }
  }
  return { x: (sx / sw + 0.5) / G, y: (sy / sw + 0.5) / G, r: radius * SCALES[f.scale[o + at]], score: top };
}

export const radiusOf = (p: Part) => p.yes.reduce((s, q) => s + q.r, 0) / Math.max(1, p.yes.length);
