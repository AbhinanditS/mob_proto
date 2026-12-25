// Colour read directly from pixels, in OKLab. Used for the palette of a
// direction, for the colour arrangement, and as the statistics that let the
// specimen shader pull two images into one palette.

export type Lab = [number, number, number];
export interface Swatch {
  lab: Lab;
  share: number;
}
export interface ColourRead {
  swatches: Swatch[]; // largest first
  mean: Lab;
  sd: Lab;
}

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

export function rgbToLab(r: number, g: number, b: number): Lab {
  const R = toLinear(r / 255);
  const G = toLinear(g / 255);
  const B = toLinear(b / 255);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

export function labToRgb([L, a, b]: Lab): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const f = (x: number) => Math.round(255 * Math.min(1, Math.max(0, toGamma(Math.max(0, x)))));
  return [
    f(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    f(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    f(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

export const hex = (lab: Lab) => "#" + labToRgb(lab).map((c) => c.toString(16).padStart(2, "0")).join("");
export const chroma = (lab: Lab) => Math.hypot(lab[1], lab[2]);
export const hue = (lab: Lab) => (Math.atan2(lab[2], lab[1]) * 180) / Math.PI;
export const labDistance = (a: Lab, b: Lab) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// k-means over a small RGBA block (e.g. one 32 × 32 thumbnail).
export function readColours(rgba: ArrayLike<number>, k = 5): ColourRead {
  const n = Math.floor(rgba.length / 4);
  const px: Lab[] = [];
  for (let i = 0; i < n; i++) px.push(rgbToLab(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]));
  const mean: Lab = [0, 0, 0];
  for (const p of px) for (let d = 0; d < 3; d++) mean[d] += p[d] / n;
  const sd: Lab = [0, 0, 0];
  for (const p of px) for (let d = 0; d < 3; d++) sd[d] += (p[d] - mean[d]) ** 2 / n;
  for (let d = 0; d < 3; d++) sd[d] = Math.sqrt(sd[d]);

  // Farthest-point start: deterministic, and it keeps small accent colours.
  const centers: Lab[] = [px.reduce((a, b) => (labDistance(b, mean) < labDistance(a, mean) ? b : a))];
  while (centers.length < k) {
    let best = px[0];
    let bd = -1;
    for (const p of px) {
      const d = Math.min(...centers.map((c) => labDistance(c, p)));
      if (d > bd) {
        bd = d;
        best = p;
      }
    }
    centers.push(best);
  }
  const count = new Array(k).fill(0);
  for (let it = 0; it < 6; it++) {
    const sum = centers.map(() => [0, 0, 0]);
    count.fill(0);
    for (const p of px) {
      let c = 0;
      let bd = Infinity;
      for (let j = 0; j < k; j++) {
        const d = labDistance(centers[j], p);
        if (d < bd) {
          bd = d;
          c = j;
        }
      }
      count[c]++;
      for (let d = 0; d < 3; d++) sum[c][d] += p[d];
    }
    for (let j = 0; j < k; j++) if (count[j] > 0) centers[j] = sum[j].map((x) => x / count[j]) as Lab;
  }
  const swatches = centers.map((lab, j) => ({ lab, share: count[j] / n })).filter((s) => s.share > 0.01);
  swatches.sort((a, b) => b.share - a.share);
  return { swatches, mean, sd };
}

const HUES: [number, string][] = [
  [-20, "pink"], [12, "rose"], [35, "red"], [62, "orange"], [88, "amber"], [112, "yellow"], [145, "green"], [172, "teal"],
  [215, "cyan"], [262, "blue"], [295, "violet"], [325, "purple"], [341, "pink"],
];

export function colourName(lab: Lab): string {
  const [L] = lab;
  const c = chroma(lab);
  if (c < 0.022) return L < 0.22 ? "black" : L < 0.42 ? "charcoal" : L < 0.62 ? "mid grey" : L < 0.82 ? "pale grey" : L < 0.94 ? "off-white" : "white";
  let h = hue(lab);
  if (h < -20) h += 360;
  let name = HUES[0][1];
  let bd = Infinity;
  for (const [at, n] of HUES) {
    const d = Math.min(Math.abs(h - at), 360 - Math.abs(h - at));
    if (d < bd) {
      bd = d;
      name = n;
    }
  }
  if (c < 0.055) {
    const warm = h > 20 && h < 120;
    if (L > 0.84) return warm ? "cream" : `${name} white`;
    if (L < 0.35) return warm ? "dark umber" : `ink ${name}`;
    if (warm) return h > 100 ? "olive grey" : L > 0.72 ? "sand" : L > 0.5 ? "taupe" : "umber";
    return `dusty ${name}`;
  }
  const tone = L < 0.36 ? "deep " : L > 0.8 ? "pale " : c > 0.17 ? "vivid " : c < 0.09 ? "muted " : "";
  return tone + name;
}
