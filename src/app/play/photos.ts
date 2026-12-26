// More programs that work with the photos themselves: cut, sort, mirror, nest,
// lay over each other, or build a picture out of all the other images.

import { rgbToLab, type Lab } from "../colour";
import { clamp, lerp } from "../types";
import { css, H, lay, W, type Ctx, type Genes, type Inks, type Source, type Tone } from "./tone";

// The other images, for the picture made of pictures.
export interface Crowd {
  tones: Lab[];
  draw(ctx: Ctx, i: number, x: number, y: number, w: number, h: number): void;
}

export interface Sheet {
  ctx: Ctx;
  a: Source;
  b: Source;
  ta: Tone;
  tb: Tone;
  g: Genes;
  c: Inks;
  r: () => number;
  scale: number; // device px per unit of the sheet
  crowd: Crowd | null;
}

const scratch = (w: number, h: number) => {
  const el = document.createElement("canvas");
  el.width = Math.max(1, Math.round(w));
  el.height = Math.max(1, Math.round(h));
  return { el, ctx: el.getContext("2d", { willReadFrequently: true })! };
};

// Strips that slide past each other.
function slices({ ctx, a, b, ta, tb, g, r }: Sheet) {
  const n = Math.round(lerp(6, 46, g.grain));
  const up = g.angle > 0.5;
  const L = up ? W : H;
  const w = L / n;
  const far = lerp(6, 120, g.shift);
  for (let k = 0; k < n; k++) {
    const q = k / n;
    const slide = g.order > 0.5 ? Math.sin(q * Math.PI * lerp(1.5, 9, g.wave)) * far : (r() - 0.5) * 2 * far;
    const two = g.accent > 0.35 && (g.order > 0.5 ? k % Math.round(lerp(6, 2, g.accent)) === 0 : r() < (g.accent - 0.3) * 0.8);
    ctx.save();
    ctx.beginPath();
    if (up) ctx.rect(k * w - 0.2, 0, w + 0.4, H);
    else ctx.rect(0, k * w - 0.2, W, w + 0.4);
    ctx.clip();
    // Three times, so that no strip runs out.
    const s = two ? b : a;
    const t = two ? tb : ta;
    for (const d of [-1, 1, 0]) lay(ctx, s, t, up ? 0 : slide + d * (W / t.frame.w) * 0.999, up ? slide + d * (H / t.frame.h) * 0.999 : 0);
    ctx.restore();
  }
}

// Every line of pixels put in order of light, but only between two limits.
function sorted({ ctx, a, ta, g, scale }: Sheet) {
  const k = clamp(scale, 1, 1.6);
  const c = scratch(W * k, H * k);
  c.ctx.setTransform(k, 0, 0, k, 0, 0);
  lay(c.ctx, a, ta);
  const w = c.el.width;
  const h = c.el.height;
  const img = c.ctx.getImageData(0, 0, w, h);
  const px = new Uint32Array(img.data.buffer);
  const lum = (p: number) => ((p & 255) * 0.3 + ((p >> 8) & 255) * 0.59 + ((p >> 16) & 255) * 0.11) / 255;
  const down = g.angle > 0.5;
  const lo = lerp(0.42, 0.06, g.weight);
  const hi = lerp(0.72, 0.98, g.weight);
  const thick = Math.max(1, Math.round(lerp(7, 1, g.grain) * k));
  const long = Math.round(lerp(40, 900, g.shift) * k);
  const N = down ? h : w;
  const M = down ? w : h;
  const run: number[] = [];
  for (let m = 0; m < M; m += thick) {
    const at = (i: number, d: number) => (down ? i * w + m + d : (m + d) * w + i);
    let from = -1;
    for (let i = 0; i <= N; i++) {
      const l = i < N ? lum(px[at(i, 0)]) : -1;
      const on = l > lo && l < hi;
      if (on && from < 0) from = i;
      if (from >= 0 && (!on || i - from >= long)) {
        run.length = 0;
        for (let j = from; j < i; j++) run.push(px[at(j, 0)]);
        run.sort((p, q) => (g.order > 0.5 ? lum(p) - lum(q) : lum(q) - lum(p)));
        for (let j = from; j < i; j++) for (let d = 0; d < thick && m + d < M; d++) px[at(j, d)] = run[j - from];
        from = on ? i : -1;
      }
    }
  }
  c.ctx.putImageData(img, 0, 0);
  ctx.drawImage(c.el, 0, 0, W, H);
}

// One wedge of the photo, mirrored around a middle. Every point of the sheet is
// folded back into the wedge and takes its colour from there.
function mirror({ ctx, a, b, ta, tb, g, scale }: Sheet) {
  const n = Math.round(lerp(2, 9, g.grain));
  const [hx, hy] = ta.heart();
  const x0 = lerp(W / 2, hx, g.order * 0.6);
  const y0 = lerp(H / 2, hy, g.order * 0.6);
  const k = clamp(scale, 0.5, 2.2);
  const from = scratch(W * k, H * k);
  from.ctx.setTransform(k, 0, 0, k, 0, 0);
  lay(from.ctx, a, ta);
  const w = from.el.width;
  const h = from.el.height;
  const src = new Uint32Array(from.ctx.getImageData(0, 0, w, h).data.buffer);
  const img = new ImageData(w, h);
  const out = new Uint32Array(img.data.buffer);
  const wedge = Math.PI / n;
  const turn = g.angle * Math.PI * 2;
  const zoom = 1 / lerp(0.8, 1.7, g.weight);
  const mx = hx + (g.shift - 0.5) * 170;
  const my = hy + (g.wave - 0.5) * 170;
  // Over the edge the photo is mirrored as well.
  const fold = (v: number, size: number) => {
    v = Math.abs(v) % (2 * size);
    return Math.min(size - 1, v >= size ? 2 * size - 1 - v : v) | 0;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = x / k - x0;
      const dy = y / k - y0;
      const r = Math.sqrt(dx * dx + dy * dy) * zoom;
      let q = Math.atan2(dy, dx) % (2 * wedge);
      if (q < 0) q += 2 * wedge;
      if (q > wedge) q = 2 * wedge - q;
      q += turn;
      out[y * w + x] = src[fold((my + Math.sin(q) * r) * k, h) * w + fold((mx + Math.cos(q) * r) * k, w)] | 0xff000000;
    }
  }
  from.ctx.putImageData(img, 0, 0);
  ctx.drawImage(from.el, 0, 0, W, H);
  if (g.accent > 0.62) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(x0, y0, lerp(30, 120, g.accent), 0, Math.PI * 2);
    ctx.clip();
    lay(ctx, b, tb);
    ctx.restore();
  }
}

// The picture inside the picture, again and again.
function echo({ ctx, a, b, ta, tb, g }: Sheet) {
  const n = Math.round(lerp(4, 16, g.grain));
  const [hx, hy] = ta.heart();
  const k = lerp(0.62, 0.9, g.grain * 0.8 + 0.1);
  lay(ctx, a, ta);
  for (let i = 1; i < n; i++) {
    const s = k ** i;
    const two = g.accent > 0.4 && i % 2 === 1;
    ctx.save();
    const cx = lerp(W / 2, hx, g.order) * (1 - s) + (W / 2) * s;
    const cy = lerp(H / 2, hy, g.order) * (1 - s) + (H / 2) * s;
    ctx.translate(cx, cy);
    ctx.rotate((g.shift - 0.5) * 0.5 * i);
    ctx.scale(s, s);
    ctx.shadowColor = "rgba(0,0,0,0.42)";
    ctx.shadowBlur = 16 * (Math.abs(ctx.getTransform().a) || 1);
    ctx.beginPath();
    if (g.round > 0.66) ctx.ellipse(0, 0, W / 2, W / 2, 0, 0, Math.PI * 2);
    else ctx.roundRect(-W / 2, -H / 2, W, H, g.round > 0.33 ? 60 : 0);
    ctx.fillStyle = "#000";
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.clip();
    ctx.translate(-W / 2, -H / 2);
    lay(ctx, two ? b : a, two ? tb : ta);
    ctx.restore();
  }
}

// Two photos through each other, as on one piece of film.
function double({ ctx, a, b, ta, tb, g }: Sheet) {
  lay(ctx, a, ta);
  ctx.save();
  const dark = a.look.groundL < 0.45;
  ctx.globalCompositeOperation = g.shift > 0.8 ? "difference" : g.shift > 0.62 ? "hard-light" : dark ? "screen" : "multiply";
  ctx.globalAlpha = lerp(0.6, 1, g.weight);
  const turn = (g.angle - 0.5) * 0.7 * (1 - g.order);
  ctx.translate(W / 2, H / 2);
  ctx.rotate(turn);
  if (g.round < 0.3) ctx.scale(-1, 1);
  ctx.translate(-W / 2, -H / 2);
  lay(ctx, b, tb, 0, 0, 1.25);
  ctx.restore();
}

// A picture made of the other images, each where its colour fits.
function mosaic({ ctx, a, ta, g, r, crowd, c }: Sheet) {
  if (!crowd) return lay(ctx, a, ta);
  const n = Math.round(lerp(12, 40, g.grain));
  const s = W / n;
  const m = Math.ceil(H / s);
  const q = scratch(n, m);
  q.ctx.setTransform(n / W, 0, 0, m / H, 0, 0);
  q.ctx.imageSmoothingQuality = "high";
  lay(q.ctx, a, ta);
  const px = q.ctx.getImageData(0, 0, n, m).data;
  const last = new Map<number, [number, number][]>();
  const gap = g.round > 0.7 ? s * 0.05 : 0;
  ctx.fillStyle = css(c.ground);
  ctx.fillRect(0, 0, W, H);
  const cells = Array.from({ length: n * m }, (_, i) => i).sort(() => r() - 0.5);
  for (const i of cells) {
    const x = i % n;
    const y = Math.floor(i / n);
    const want = rgbToLab(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]);
    let best = 0;
    let least = Infinity;
    crowd.tones.forEach((t, k) => {
      let d = Math.hypot((t[0] - want[0]) * 1.6, t[1] - want[1], t[2] - want[2]);
      // The same image again only at a distance.
      for (const [u, v] of last.get(k) ?? []) d += Math.max(0, 0.16 - Math.hypot(u - x, v - y) * 0.028);
      if (d < least) {
        least = d;
        best = k;
      }
    });
    last.set(best, [...(last.get(best) ?? []), [x, y]]);
    crowd.draw(ctx, best, x * s + gap, y * s + gap, s - gap * 2 + 0.3, s - gap * 2 + 0.3);
  }
  // A little of the photo over it helps the eye.
  ctx.save();
  ctx.globalAlpha = lerp(0.12, 0.6, g.weight);
  ctx.globalCompositeOperation = "soft-light";
  lay(ctx, a, ta);
  ctx.globalAlpha = lerp(0, 0.42, g.weight);
  ctx.globalCompositeOperation = "source-over";
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(q.el, 0, 0, W, H);
  ctx.restore();
}

export const photos = { slices, sorted, mirror, echo, double, mosaic };
