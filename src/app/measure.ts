// Plain physical qualities of an image, measured from its pixels. No model.
// Each becomes a place from 0 to 1 among all images, so the middle of a slider
// is always the middle of the board.

import { rgbToLab } from "./colour";

export const QUALITIES = [
  { key: "full", a: "Empty", b: "Full" },
  { key: "light", a: "Dark", b: "Light" },
  { key: "colour", a: "Grey", b: "Colour" },
  { key: "sharp", a: "Soft", b: "Sharp" },
  { key: "straight", a: "Curved", b: "Straight" },
  { key: "made", a: "Natural", b: "Digital" },
] as const;
export type Quality = (typeof QUALITIES)[number]["key"];
export const Q = QUALITIES.length;

const N = 128;

// Raw values of the first five, from a 128 px rendition stretched to a square.
export function measure(rgba: ArrayLike<number>, aspect: number): number[] {
  const L = new Float32Array(N * N);
  let light = 0;
  let colour = 0;
  for (let i = 0; i < N * N; i++) {
    const [l, a, b] = rgbToLab(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]);
    L[i] = l;
    light += l;
    colour += Math.hypot(a, b);
  }
  const sx = N; // slopes per image height, whatever the shape of the image
  const kx = 1 / aspect;
  let busy = 0;
  let along = 0;
  let all = 0;
  const steps: number[] = [];
  for (let y = 1; y < N - 1; y++) {
    for (let x = 1; x < N - 1; x++) {
      const i = y * N + x;
      const gx = ((L[i + 1] - L[i - 1]) / 2) * kx;
      const gy = (L[i + N] - L[i - N]) / 2;
      const g = Math.hypot(gx, gy);
      if (g > 0.02) busy++;
      if (g > 0.012) {
        // cos 4θ is 1 for upright and level edges, and -1 for diagonals; an
        // even mix of all angles gives 0.
        const t = Math.atan2(gy, gx);
        along += g * Math.cos(4 * t);
        all += g;
      }
      steps.push(g);
    }
  }
  steps.sort((p, q) => q - p);
  // How steep the steepest edges are, against how much contrast there is.
  const top = steps.slice(0, 160).reduce((s, x) => s + x, 0) / 160;
  const lo = [...L].sort((p, q) => p - q);
  const range = lo[Math.floor(lo.length * 0.98)] - lo[Math.floor(lo.length * 0.02)];
  return [busy / (N * N), light / (N * N), colour / (N * N), (top * sx) / (range * sx + 0.06 * sx), all > 0 ? along / all : 0];
}

// Values → places from 0 to 1. Equal values share a place.
export function places(values: number[]): number[] {
  const sorted = [...values].sort((a, b) => a - b);
  const n = Math.max(1, sorted.length - 1);
  return values.map((v) => {
    let lo = 0;
    let hi = sorted.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (sorted[m] < v) lo = m + 1;
      else hi = m;
    }
    let end = lo;
    while (end + 1 < sorted.length && sorted[end + 1] === v) end++;
    return (lo + end) / 2 / n;
  });
}
