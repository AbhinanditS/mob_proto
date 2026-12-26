// What every small part of an image looks like, from the DINOv3 patch tokens
// that also find its subject. A grid of short vectors per image, so that one
// part can be compared with every part of every image within a frame.
// Used by scripts/details.ts for the board and by the browser for images that
// are added.

import { SUBJECT_GRID } from "./subject";

export const DETAIL_GRID = 20; // parts per side
export const DETAIL_DIM = 24;
export const PARTS = DETAIL_GRID * DETAIL_GRID;

export interface Basis {
  mean: Float32Array; // D
  axes: Float32Array; // DETAIL_DIM × D
  place: Float32Array; // PARTS × DETAIL_DIM: what a place in the frame adds by itself
}

// The 28 × 28 tokens resampled to the grid. Row by row, D values each.
export function gridTokens(tokens: Float32Array, dim: number): Float32Array {
  const g = SUBJECT_GRID;
  const n = DETAIL_GRID;
  const off = tokens.length / dim - g * g;
  const out = new Float32Array(PARTS * dim);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const fx = ((x + 0.5) / n) * g - 0.5;
      const fy = ((y + 0.5) / n) * g - 0.5;
      const x0 = Math.max(0, Math.floor(fx));
      const y0 = Math.max(0, Math.floor(fy));
      const x1 = Math.min(g - 1, x0 + 1);
      const y1 = Math.min(g - 1, y0 + 1);
      const u = fx - x0;
      const v = fy - y0;
      const o = (y * n + x) * dim;
      for (const [px, py, w] of [[x0, y0, (1 - u) * (1 - v)], [x1, y0, u * (1 - v)], [x0, y1, (1 - u) * v], [x1, y1, u * v]]) {
        const s = (off + py * g + px) * dim;
        for (let d = 0; d < dim; d++) out[o + d] += w * tokens[s + d];
      }
    }
  }
  return out;
}

export function project(grid: Float32Array, dim: number, b: Pick<Basis, "mean" | "axes">): Float32Array {
  const out = new Float32Array(PARTS * DETAIL_DIM);
  for (let i = 0; i < PARTS; i++) {
    for (let k = 0; k < DETAIL_DIM; k++) {
      let s = 0;
      for (let d = 0; d < dim; d++) s += (grid[i * dim + d] - b.mean[d]) * b.axes[k * dim + d];
      out[i * DETAIL_DIM + k] = s;
    }
  }
  return out;
}

// Unit vectors as bytes, without the part that depends only on the place.
export function pack(p: Float32Array, place: Float32Array): Int8Array {
  const out = new Int8Array(p.length);
  for (let i = 0; i < PARTS; i++) {
    let n = 0;
    for (let k = 0; k < DETAIL_DIM; k++) n += (p[i * DETAIL_DIM + k] - place[i * DETAIL_DIM + k]) ** 2;
    n = Math.sqrt(n) || 1;
    for (let k = 0; k < DETAIL_DIM; k++) out[i * DETAIL_DIM + k] = Math.round(((p[i * DETAIL_DIM + k] - place[i * DETAIL_DIM + k]) / n) * 127);
  }
  return out;
}

export function readBasis(buf: ArrayBuffer): Basis {
  const f = new Float32Array(buf);
  const D = (f.length - PARTS * DETAIL_DIM) / (DETAIL_DIM + 1);
  return { mean: f.subarray(0, D), axes: f.subarray(D, D + D * DETAIL_DIM), place: f.subarray(D + D * DETAIL_DIM) };
}
