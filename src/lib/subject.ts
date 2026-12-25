// Where the subject of an image is, from DINOv3 patch tokens. No extra model:
// the patches of one object point the same way in feature space, so a
// normalized cut of the patch graph (as in TokenCut) separates it from the
// rest. Used by scripts/lexicon.ts for the board and by the browser for images
// that are added.

export const SUBJECT_INPUT = 448; // px, square; 28 × 28 patches of 16 px
export const SUBJECT_GRID = SUBJECT_INPUT / 16;

const LINK = 0.5; // cosine above which two patches belong together
const MEAN = [0.485, 0.456, 0.406];
const SD = [0.229, 0.224, 0.225];

// RGB or RGBA bytes of a SUBJECT_INPUT square → planar, normalized floats.
export function subjectInput(px: ArrayLike<number>, channels: number): Float32Array {
  const n = SUBJECT_INPUT * SUBJECT_INPUT;
  const out = new Float32Array(3 * n);
  for (let c = 0; c < 3; c++) for (let i = 0; i < n; i++) out[c * n + i] = (px[i * channels + c] / 255 - MEAN[c]) / SD[c];
  return out;
}

// tokens: [1, T, D] flattened, the grid patches last. Returns 0..1 per patch,
// row by row: 1 = subject, 0 = ground, 0.5 = undecided.
export function subjectMask(tokens: Float32Array, dim: number): Float32Array {
  const g = SUBJECT_GRID;
  const P = g * g;
  const off = tokens.length / dim - P;
  // Unit vectors after removing what every patch shares.
  const X = new Float32Array(P * dim);
  const mean = new Float32Array(dim);
  for (let i = 0; i < P; i++) for (let d = 0; d < dim; d++) mean[d] += tokens[(off + i) * dim + d] / P;
  for (let i = 0; i < P; i++) {
    let n = 0;
    for (let d = 0; d < dim; d++) {
      const x = tokens[(off + i) * dim + d] - 0.35 * mean[d];
      X[i * dim + d] = x;
      n += x * x;
    }
    n = Math.sqrt(n) || 1;
    for (let d = 0; d < dim; d++) X[i * dim + d] /= n;
  }
  const W = new Float32Array(P * P);
  const deg = new Float32Array(P);
  for (let a = 0; a < P; a++) {
    for (let b = a; b < P; b++) {
      let s = 0;
      const ia = a * dim;
      const ib = b * dim;
      for (let d = 0; d < dim; d++) s += X[ia + d] * X[ib + d];
      const w = s > LINK ? s : 0.002;
      W[a * P + b] = W[b * P + a] = w;
    }
  }
  for (let a = 0; a < P; a++) for (let b = 0; b < P; b++) deg[a] += W[a * P + b];

  // Second eigenvector of the normalized graph, by power iteration with the
  // trivial one removed.
  const root = deg.map(Math.sqrt);
  let total = 0;
  for (const d of deg) total += d;
  const trivial = root.map((r) => r / Math.sqrt(total));
  let v = Float32Array.from({ length: P }, (_, i) => {
    const x = (i % g) / (g - 1) - 0.5;
    const y = Math.floor(i / g) / (g - 1) - 0.5;
    return 0.25 - Math.hypot(x, y) + 0.01 * Math.sin(i * 1.7);
  });
  const w = new Float32Array(P);
  for (let it = 0; it < 50; it++) {
    let along = 0;
    for (let i = 0; i < P; i++) along += v[i] * trivial[i];
    for (let i = 0; i < P; i++) v[i] = (v[i] - along * trivial[i]) / root[i];
    let norm = 0;
    for (let a = 0; a < P; a++) {
      let s = 0;
      const row = a * P;
      for (let b = 0; b < P; b++) s += W[row + b] * v[b];
      w[a] = s / root[a];
      norm += w[a] * w[a];
    }
    norm = Math.sqrt(norm) || 1;
    // Shifted by the identity, so the iteration favours the positive end.
    v = v.map((x, i) => 0.5 * (w[i] / norm) + 0.5 * x * root[i]);
    let n2 = 0;
    for (const x of v) n2 += x * x;
    n2 = Math.sqrt(n2) || 1;
    for (let i = 0; i < P; i++) v[i] /= n2;
  }
  const e = v.map((x, i) => x / root[i]);

  // Two groups by the split with the largest gap in means (Otsu).
  const sorted = Float32Array.from(e).sort();
  let cut = 0;
  let best = -1;
  let sum = 0;
  let all = 0;
  for (const x of sorted) all += x;
  for (let k = 1; k < P; k++) {
    sum += sorted[k - 1];
    const a = sum / k;
    const b = (all - sum) / (P - k);
    const s = k * (P - k) * (b - a) ** 2;
    if (s > best) {
      best = s;
      cut = (sorted[k - 1] + sorted[k]) / 2;
    }
  }
  // The subject is the group nearer to the middle and further from the border.
  const inner = [0, 0];
  const edge = [0, 0];
  const count = [1e-6, 1e-6];
  for (let i = 0; i < P; i++) {
    const x = ((i % g) + 0.5) / g - 0.5;
    const y = (Math.floor(i / g) + 0.5) / g - 0.5;
    const k = e[i] > cut ? 1 : 0;
    count[k]++;
    inner[k] += Math.exp(-(x * x + y * y) / 0.08);
    if (Math.max(Math.abs(x), Math.abs(y)) > 0.5 - 1 / g) edge[k]++;
  }
  const lean = (k: number) => inner[k] / count[k] - 0.8 * (edge[k] / count[k]);
  const sign = lean(1) >= lean(0) ? 1 : -1;
  const lo = sorted[Math.floor(P * 0.02)];
  const hi = sorted[Math.floor(P * 0.98)];
  return e.map((x) => {
    const t = x > cut ? (x - cut) / Math.max(1e-9, hi - cut) : (x - cut) / Math.max(1e-9, cut - lo);
    return Math.min(1, Math.max(0, 0.5 + 0.9 * sign * t));
  });
}

// How usable a mask is as a shape: a clear, compact subject that is neither a
// speck nor the whole picture.
export function subjectClarity(mask: ArrayLike<number>): number {
  let area = 0;
  let sure = 0;
  for (let i = 0; i < mask.length; i++) {
    area += mask[i] > 0.5 ? 1 : 0;
    sure += Math.abs(mask[i] - 0.5) * 2;
  }
  area /= mask.length;
  sure /= mask.length;
  const fit = Math.min(1, area / 0.08) * Math.min(1, Math.max(0, (0.85 - area) / 0.25));
  return sure * fit;
}

// ---- pixel-level mask -------------------------------------------------------------

const lum = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;
const step = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Join the patch mask with the pixels of a small square rendition (RGBA).
// On an even ground, anything that differs from the ground is the figure, to
// the pixel: a pixel smile, an icon set, a thin ring. On a busy ground the
// patch mask decides and only its edge follows the colours.
export function refineMask(rgba: ArrayLike<number>, size: number, patch: Float32Array | null): Uint8ClampedArray {
  const n = size * size;
  const out = new Uint8ClampedArray(n);
  // Ground colour: the median of the border.
  const rim: [number[], number[], number[]] = [[], [], []];
  const w = 3;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (x >= w && y >= w && x < size - w && y < size - w) continue;
      for (let c = 0; c < 3; c++) rim[c].push(rgba[(y * size + x) * 4 + c]);
    }
  }
  const ground = rim.map((a) => a.slice().sort((p, q) => p - q)[a.length >> 1]);
  const off = (i: number) => {
    const r = rgba[i * 4] - ground[0];
    const g = rgba[i * 4 + 1] - ground[1];
    const b = rgba[i * 4 + 2] - ground[2];
    return Math.hypot(r, g, b) / 255;
  };
  let calm = 0;
  for (let k = 0; k < rim[0].length; k++) calm += Math.hypot(rim[0][k] - ground[0], rim[1][k] - ground[1], rim[2][k] - ground[2]) / 255 < 0.09 ? 1 : 0;
  const even = step(0.72, 0.92, calm / rim[0].length);

  const g = SUBJECT_GRID;
  const at = (i: number) => {
    if (!patch) return 0.5;
    // Bilinear read of the patch grid.
    const x = Math.min(g - 1.001, Math.max(0, (((i % size) + 0.5) / size) * g - 0.5));
    const y = Math.min(g - 1.001, Math.max(0, ((Math.floor(i / size) + 0.5) / size) * g - 0.5));
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const u = x - x0;
    const v = y - y0;
    const p = (a: number, b: number) => patch[Math.min(g - 1, b) * g + Math.min(g - 1, a)];
    return (p(x0, y0) * (1 - u) + p(x0 + 1, y0) * u) * (1 - v) + (p(x0, y0 + 1) * (1 - u) + p(x0 + 1, y0 + 1) * u) * v;
  };

  const ink = new Float32Array(n);
  const soft = new Float32Array(n);
  let filled = 0;
  let inside = 0;
  for (let i = 0; i < n; i++) {
    ink[i] = step(0.07, 0.2, off(i));
    soft[i] = at(i);
    if (patch && soft[i] > 0.6) {
      inside++;
      filled += ink[i];
    }
  }
  // A solid thing with highlights in the colour of the ground gets its holes
  // filled; a drawing made of lines keeps them open.
  const solid = inside > 0 && filled / inside > 0.62;

  // The patch mask is coarse. Average it over neighbours of the same colour,
  // twice, so its edge moves onto the edge in the picture.
  if (patch && even < 1) {
    const R = 7;
    const near: number[] = [];
    for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) near.push(Math.exp(-(x * x + y * y) / 26));
    for (let pass = 0; pass < 2; pass++) {
      const from = soft.slice();
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const i = y * size + x;
          let s = 0;
          let w = 0;
          for (let v = -R; v <= R; v++) {
            const yy = y + v;
            if (yy < 0 || yy >= size) continue;
            for (let u = -R; u <= R; u++) {
              const xx = x + u;
              if (xx < 0 || xx >= size) continue;
              const j = yy * size + xx;
              const r = rgba[i * 4] - rgba[j * 4];
              const g2 = rgba[i * 4 + 1] - rgba[j * 4 + 1];
              const b2 = rgba[i * 4 + 2] - rgba[j * 4 + 2];
              const k = near[(v + R) * (2 * R + 1) + u + R] * Math.exp(-(r * r + g2 * g2 + b2 * b2) / 900);
              s += k * from[j];
              w += k;
            }
          }
          soft[i] = s / w;
        }
      }
    }
  }
  for (let i = 0; i < n; i++) {
    let m = soft[i];
    m = step(0.36, 0.64, m);
    const flat = solid ? Math.max(ink[i], m) : ink[i];
    // Without the model, a busy picture has no known subject: use its light.
    const busy = patch ? m : step(0.35, 0.65, lum(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]) / 255);
    out[i] = 255 * (busy + (flat - busy) * even);
  }
  return withoutSpecks(out, size);
}

// Small parts next to a much larger one (a caption, a logo in the corner) are
// not the subject. A set of equal parts stays whole.
function withoutSpecks(mask: Uint8ClampedArray, size: number): Uint8ClampedArray {
  const n = size * size;
  const part = new Int32Array(n).fill(-1);
  const area: number[] = [];
  const stack: number[] = [];
  for (let i = 0; i < n; i++) {
    if (mask[i] < 110 || part[i] >= 0) continue;
    const id = area.length;
    area.push(0);
    stack.push(i);
    part[i] = id;
    while (stack.length) {
      const j = stack.pop()!;
      area[id]++;
      const x = j % size;
      const y = (j - x) / size;
      for (let v = -1; v <= 1; v++) {
        for (let u = -1; u <= 1; u++) {
          const xx = x + u;
          const yy = y + v;
          if (xx < 0 || yy < 0 || xx >= size || yy >= size) continue;
          const k = yy * size + xx;
          if (mask[k] >= 110 && part[k] < 0) {
            part[k] = id;
            stack.push(k);
          }
        }
      }
    }
  }
  if (area.length < 2) return mask;
  // Large parts stay. Smaller ones stay when they are close to what stays: the
  // eyes of a face, but not the line of text in the corner.
  const large = Math.max(...area);
  const boxes = area.map(() => [size, size, 0, 0]);
  for (let i = 0; i < n; i++) {
    if (part[i] < 0) continue;
    const q = boxes[part[i]];
    const x = i % size;
    const y = (i - x) / size;
    q[0] = Math.min(q[0], x);
    q[1] = Math.min(q[1], y);
    q[2] = Math.max(q[2], x);
    q[3] = Math.max(q[3], y);
  }
  const gap = (a: number[], b: number[]) => Math.hypot(Math.max(0, a[0] - b[2], b[0] - a[2]), Math.max(0, a[1] - b[3], b[1] - a[3]));
  const keep = area.map((a) => a >= large * 0.34);
  for (let more = true; more; ) {
    more = false;
    area.forEach((a, i) => {
      if (keep[i] || a < large * 0.015) return;
      if (boxes.some((q, j) => keep[j] && gap(q, boxes[i]) < size * 0.12)) keep[i] = more = true;
    });
  }
  for (let i = 0; i < n; i++) {
    if (part[i] >= 0) {
      if (!keep[part[i]]) mask[i] = 0;
    } else if (mask[i] > 0) {
      // Soft pixels go with the parts they touch.
      const x = i % size;
      const y = (i - x) / size;
      let near = false;
      for (let v = -2; v <= 2 && !near; v++) {
        for (let u = -2; u <= 2 && !near; u++) {
          const k = (y + v) * size + x + u;
          if (x + u >= 0 && x + u < size && y + v >= 0 && y + v < size && part[k] >= 0 && keep[part[k]]) near = true;
        }
      }
      if (!near) mask[i] = 0;
    }
  }
  return mask;
}
