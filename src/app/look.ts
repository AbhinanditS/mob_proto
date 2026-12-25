// What an image can give to a combination, measured from a 128 px rendition
// with its subject mask in the alpha channel. No model runs here.
//
//   form     the subject, framed so it fills a tile
//   matter   the square where the image is most like a material: even light,
//            fine detail, no object in it
//   lut      patches of the image ordered from dark to light, so another
//            picture can be laid out of them

import { rgbToLab, type Lab } from "./colour";
import { clamp } from "./types";

export const LOOK_SIZE = 128;
export const LUT = 16;

export type Frame = [number, number, number, number]; // center and half size, in image coordinates 0..1

export interface Look {
  clarity: number; // 0..1, how clear the subject is as a shape
  matter: number; // 0..1, how good the material sample is
  frame: Frame; // the subject, framed
  patch: Frame; // the material sample
  groundL: number; // lightness around the subject
  figureL: number; // lightness of the subject
  even: boolean; // plain ground: the frame may be wider than the image
  lut: number[]; // LUT × (x, y)
}

export const PLAIN_LOOK: Look = {
  clarity: 0.4, matter: 0.4, frame: [0.5, 0.5, 0.5, 0.5], patch: [0.5, 0.5, 0.32, 0.32], groundL: 0.8, figureL: 0.4, even: false,
  lut: Array.from({ length: LUT * 2 }, () => 0.5),
};

export function readLook(rgba: ArrayLike<number>, aspect: number): Look {
  const N = LOOK_SIZE;
  const lab: Lab[] = [];
  for (let i = 0; i < N * N; i++) lab.push(rgbToLab(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]));
  const mask = (i: number) => rgba[i * 4 + 3] / 255;

  // Subject: extent without the outer 3 % of its area, so specks do not count.
  const cols = new Float32Array(N);
  const rows = new Float32Array(N);
  let area = 0;
  let sure = 0;
  let gl = 0;
  let gn = 0;
  let fl = 0;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = y * N + x;
      const m = mask(i);
      area += m;
      sure += Math.abs(m - 0.5) * 2;
      cols[x] += m;
      rows[y] += m;
      if (m < 0.3) {
        gl += lab[i][0];
        gn++;
      }
      fl += m * lab[i][0];
    }
  }
  const span = (a: Float32Array): [number, number] => {
    let s = 0;
    let lo = 0;
    let hi = N - 1;
    for (let i = 0; i < N; i++) {
      s += a[i];
      if (s < area * 0.03) lo = i;
      if (s <= area * 0.97) hi = i;
    }
    return [lo / N, (hi + 1) / N];
  };
  const share = area / (N * N);
  sure /= N * N;
  // Where the mass is: a caption in a corner must not push the frame wide.
  const tight = (a: Float32Array): [number, number] => {
    const [lo, hi] = span(a);
    let m = 0;
    let v = 0;
    for (let i = 0; i < N; i++) m += (a[i] * (i + 0.5)) / N / Math.max(area, 1e-6);
    for (let i = 0; i < N; i++) v += (a[i] * ((i + 0.5) / N - m) ** 2) / Math.max(area, 1e-6);
    const r = 2 * Math.sqrt(v) + 0.01;
    return [Math.max(lo, m - r), Math.min(hi, m + r)];
  };
  const [x0, x1] = tight(cols);
  const [y0, y1] = tight(rows);
  const clarity = clamp(sure) * clamp(share / 0.03) * clamp((0.82 - share) / 0.25);

  // An even border means more of the same ground can be shown around it.
  let calm = 0;
  let rim = 0;
  const groundL = gn > 0 ? gl / gn : 0.8;
  for (let i = 0; i < N; i++) {
    for (const k of [i, (N - 1) * N + i, i * N, i * N + N - 1]) {
      rim++;
      if (Math.abs(lab[k][0] - groundL) < 0.07) calm++;
    }
  }
  const even = calm / rim > 0.8;

  // Sizes in units of the image height; w = aspect.
  const cover = Math.min(1, aspect);
  let side = cover;
  let cx = 0.5;
  let cy = 0.5;
  if (clarity > 0.25) {
    side = clamp(Math.max((x1 - x0) * aspect, y1 - y0) / 0.7, 0.24 * cover, even ? Math.max(1, aspect) : cover);
    cx = (x0 + x1) / 2;
    cy = (y0 + y1) / 2;
    if (!even) {
      cx = clamp(cx, side / 2 / aspect, 1 - side / 2 / aspect);
      cy = clamp(cy, side / 2, 1 - side / 2);
    }
  }
  const frame: Frame = [cx, cy, side / 2 / aspect, side / 2];

  // Material: slide a window and score fine detail against uneven light.
  const B = 8;
  const G = N / B;
  const mean = new Float32Array(G * G);
  const fine = new Float32Array(G * G);
  const sub = new Float32Array(G * G);
  const hard = new Float32Array(G * G); // share of sharp jumps: letters and lines
  for (let by = 0; by < G; by++) {
    for (let bx = 0; bx < G; bx++) {
      let s = 0;
      let e = 0;
      let m = 0;
      let j = 0;
      for (let y = 0; y < B; y++) {
        for (let x = 0; x < B; x++) {
          const i = (by * B + y) * N + bx * B + x;
          s += lab[i][0];
          m += mask(i);
          const r = x < B - 1 ? lab[i + 1] : lab[i - 1];
          const d = y < B - 1 ? lab[i + N] : lab[i - N];
          if (Math.abs(lab[i][0] - r[0]) > 0.13 || Math.abs(lab[i][0] - d[0]) > 0.13) j++;
          e += Math.abs(lab[i][0] - r[0]) + Math.abs(lab[i][0] - d[0]) + Math.abs(lab[i][1] - r[1]) + Math.abs(lab[i][2] - r[2]);
        }
      }
      const k = by * G + bx;
      mean[k] = s / (B * B);
      fine[k] = e / (B * B);
      sub[k] = m / (B * B);
      hard[k] = j / (B * B);
    }
  }
  const few: number[] = [];
  let best = -1;
  let patch: Frame = [0.5, 0.5, 0.32 / Math.max(1, aspect), 0.32 * Math.min(1, aspect)];
  for (const size of [0.62, 0.46, 0.34]) {
    // A square in pixels: fewer columns than rows in a wide image.
    const w = Math.max(3, Math.round((size * cover * G) / aspect));
    const h = Math.max(3, Math.round(size * cover * G));
    for (let y = 0; y + h <= G; y++) {
      for (let x = 0; x + w <= G; x++) {
        let a = 0;
        let a2 = 0;
        let s = 0;
        let s2 = 0;
        let lines = 0;
        for (let v = y; v < y + h; v++) {
          for (let u = x; u < x + w; u++) {
            const k = v * G + u;
            a += mean[k];
            a2 += mean[k] ** 2;
            s += sub[k];
            lines += hard[k];
            s2 += sub[k] ** 2;
          }
        }
        const c = w * h;
        // Detail must be everywhere in the window, not on one line across it.
        few.length = 0;
        for (let v = y; v < y + h; v++) for (let u = x; u < x + w; u++) few.push(fine[v * G + u]);
        few.sort((p, q) => p - q);
        const detail = few[Math.floor(c * 0.35)];
        const uneven = Math.sqrt(Math.max(0, a2 / c - (a / c) ** 2));
        const edge = Math.sqrt(Math.max(0, s2 / c - (s / c) ** 2)); // half subject, half ground
        const score = (1 - Math.exp(-detail / 0.013)) * Math.exp((-5 * lines) / c) * Math.exp(-uneven / 0.1) * (1 - 0.7 * clamp(edge / 0.5)) * (0.8 + 0.35 * size);
        if (score > best) {
          best = score;
          patch = [(x + w / 2) / G, (y + h / 2) / G, w / G / 2 - 0.004, h / G / 2 - 0.004];
        }
      }
    }
  }

  // Patches from dark to light, each as plain as possible.
  const order = Array.from({ length: G * G }, (_, k) => k).filter((k) => k % G > 0 && k % G < G - 1 && k >= G && k < G * (G - 1)).sort((p, q) => mean[p] - mean[q]);
  const lut: number[] = [];
  for (let j = 0; j < LUT; j++) {
    const from = Math.floor((j / LUT) * order.length);
    const to = Math.max(from + 1, Math.floor(((j + 1) / LUT) * order.length));
    let pick = order[from];
    let ps = -Infinity;
    for (let q = from; q < to; q++) {
      const s = Math.min(fine[order[q]], 0.05) - 0.4 * Math.abs(q - (from + to) / 2) / order.length;
      if (s > ps) {
        ps = s;
        pick = order[q];
      }
    }
    lut.push(((pick % G) + 0.5) / G, (Math.floor(pick / G) + 0.5) / G);
  }
  return { clarity, matter: clamp(best), frame, patch, groundL, figureL: area > 1 ? fl / area : 0.4, even, lut };
}
