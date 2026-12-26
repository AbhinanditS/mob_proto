// Small drawing programs. Each one takes a picture apart and puts it together
// by a rule: lines, dots, tiles, rings, currents, words, layers of paper, a
// weave of two photos, turned discs, a joiner, shards. What it does is set by a
// list of numbers, its genes, so sketches can be crossed and changed.
// No image model: every mark is computed, and the drawn ones are vectors.

import { clamp, lerp } from "../types";
import { cut, site } from "./cells";
import { marks } from "./marks";
import { photos, type Crowd } from "./photos";
import { labToRgb } from "../colour";
import { arc, css, curve, field, fillAbove, H, inksOf, lay, ramp, random, ribbon, Tone, W, type Ctx, type Draw, type GeneKey, type Genes, type Inks, type Pen, type Source } from "./tone";

export { GENES, H, inksOf, mixInks, random, W, type GeneKey, type Genes, type Inks, type Pen, type Source } from "./tone";
export type { Crowd } from "./photos";

export const DRAWN = ["lines", "rings", "flow", "ridges", "hatch", "contour", "threads", "scribble", "dots", "stipple", "pixels", "bubbles", "words", "tiles", "maze", "facets", "growth", "paper"] as const;
export const PHOTO = ["weave", "discs", "joiner", "shards", "slices", "sorted", "mirror", "echo", "double", "mosaic"] as const;
export const RULES = [...DRAWN, ...PHOTO];
export type Rule = (typeof RULES)[number];

// For the list of programs.
export const FAMILIES: { name: string; rules: Rule[] }[] = [
  { name: "Lines", rules: ["lines", "rings", "flow", "ridges", "hatch", "contour", "threads", "scribble"] },
  { name: "Marks", rules: ["dots", "stipple", "pixels", "bubbles", "words"] },
  { name: "Shapes", rules: ["tiles", "maze", "facets", "growth", "paper"] },
  { name: "Photo", rules: ["weave", "discs", "joiner", "shards", "slices", "sorted", "mirror", "echo", "double", "mosaic"] },
];
export const nameOfRule = (r: Rule) => (r === "sorted" ? "Sort" : r.charAt(0).toUpperCase() + r.slice(1));

// The genes that change something in a program, and what they are called there.
// The first two are the ones a finger bends.
export const USES: Record<Rule, Partial<Record<GeneKey, string>>> = {
  lines: { angle: "Angle", wave: "Wave", grain: "Fine", weight: "Weight", accent: "Accent" },
  rings: { wave: "Wave", grain: "Fine", weight: "Weight", shift: "Middle", order: "Spiral", accent: "Accent" },
  flow: { angle: "Turn", wave: "Swell", grain: "Fine", weight: "Weight", order: "Length", accent: "Accent" },
  ridges: { wave: "Height", grain: "Rows", weight: "Weight", round: "Taper", accent: "Accent" },
  hatch: { angle: "Angle", shift: "Cross", grain: "Fine", weight: "Weight", order: "Steady", accent: "Accent" },
  contour: { round: "Smooth", grain: "Levels", weight: "Weight", accent: "Accent" },
  threads: { round: "Frame", grain: "Threads", weight: "Contrast", order: "Nails", accent: "Accent" },
  scribble: { round: "Loops", grain: "Fine", weight: "Weight", wave: "Long lines" },
  dots: { angle: "Angle", grain: "Fine", weight: "Weight", round: "Round", order: "Order", shift: "Stagger", accent: "Accent" },
  stipple: { weight: "Size", grain: "Fine", order: "Even", accent: "Accent" },
  pixels: { grain: "Fine", weight: "Contrast", order: "Pattern", round: "Shape", accent: "Colours" },
  bubbles: { grain: "Fine", weight: "Contrast", shift: "Hollow" },
  words: { grain: "Fine", weight: "Weight", order: "Scale", accent: "Accent" },
  tiles: { grain: "Fine", weight: "Detail", round: "Round", order: "Quiet", accent: "Accent" },
  maze: { grain: "Fine", weight: "Weight", round: "Round", order: "Regular", accent: "Accent" },
  facets: { grain: "Fine", weight: "Contrast", order: "Edges", shift: "Gaps" },
  growth: { weight: "Picture", grain: "Fine", wave: "Width", order: "Age", accent: "Accent" },
  paper: { weight: "Weight", round: "Smooth", grain: "Layers", shift: "Shadow" },
  weave: { shift: "Offset", grain: "Strips", order: "Pattern", weight: "Shade" },
  discs: { shift: "Turn", weight: "Size", grain: "Rings", order: "Middle", round: "Shape", angle: "Angle", wave: "Zoom", accent: "Second" },
  joiner: { shift: "Drift", wave: "Zoom", grain: "Prints", order: "Tidy", round: "Border", accent: "Second" },
  shards: { shift: "Turn", grain: "Pieces", order: "Even", weight: "Gaps", wave: "Zoom", accent: "Second" },
  slices: { shift: "Slide", wave: "Wave", grain: "Strips", angle: "Upright", order: "Regular", accent: "Second" },
  sorted: { weight: "Amount", shift: "Length", grain: "Fine", angle: "Upright", order: "Reverse" },
  mirror: { shift: "Across", wave: "Down", angle: "Turn", grain: "Wedges", weight: "Zoom", order: "Middle", accent: "Second" },
  echo: { shift: "Turn", grain: "Copies", round: "Shape", order: "Middle", accent: "Second" },
  double: { angle: "Turn", weight: "Strength", shift: "Mode", order: "Straight", round: "Flip" },
  mosaic: { grain: "Fine", weight: "Clear", round: "Gaps" },
};
// These work in every program.
export const COMMON: Partial<Record<GeneKey, string>> = { zoom: "Crop", x: "Across", y: "Down", margin: "Margin" };
export const genesOf = (r: Rule) => [...Object.keys(USES[r]), ...Object.keys(COMMON), ...(isPhoto(r) ? [] : ["cutout"])] as GeneKey[];

export interface Sketch {
  id: string;
  rule: Rule;
  form: string; // the image that is drawn
  other: string; // the second photo, for rules that use two
  tint: string; // the image the colours come from
  inks?: Inks; // or these colours
  n: Genes;
  seed: number;
  parents: string[];
}

// ---- the rules ---------------------------------------------------------------------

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
  const f = field(t, 5, Math.round(lerp(1, 7, g.round)));
  for (let k = 0; k < n; k++) {
    pen.fill(css(ramp(c, (k + 1) / n)));
    fillAbove(pen, f, ((k + 0.7) / (n + 0.4)) ** lerp(1.3, 0.8, g.weight));
    pen.end(0.6, g.shift > 0.3 ? 9 : 0);
  }
};

const PROGRAMS: Record<(typeof DRAWN)[number], Draw> = { lines, dots, tiles, rings, flow, words: letters, paper, ...marks };

export const inksFor = (s: Sketch, tint: Source) => s.inks ?? inksOf(tint.colours, s.n.ground);
const SIDE = 0.13; // the widest margin, as a share of the width

// Draw with a pen: canvas or SVG.
export function drawMarks(pen: Pen, s: Sketch, form: Source, tint: Source): Inks {
  const c = inksFor(s, tint);
  pen.fill(css(c.ground));
  pen.poly([0, 0, W, 0, W, H, 0, H]);
  pen.end();
  if (s.n.margin > 0.04) pen.inset(s.n.margin * SIDE);
  PROGRAMS[s.rule as (typeof DRAWN)[number]](pen, new Tone(form, s.n), s.n, c, random(s.seed), form.words.length ? form.words : ["river"]);
  return c;
}

// ---- photos ----------------------------------------------------------------------------

export function drawPhoto(ctx: Ctx, s: Sketch, a: Source, b: Source, tint: Source, crowd: Crowd | null = null) {
  const c = inksFor(s, tint);
  const m = s.n.margin > 0.04 ? s.n.margin * SIDE : 0;
  const k = ctx.getTransform().a || 1;
  ctx.fillStyle = css(c.ground);
  ctx.fillRect(0, 0, W, H);
  ctx.save();
  if (m) {
    ctx.beginPath();
    ctx.rect(W * m, W * m, W * (1 - 2 * m), H - 2 * W * m);
    ctx.clip();
    ctx.translate(W * m, H * m);
    ctx.scale(1 - 2 * m, 1 - 2 * m);
  }
  cutPhoto(ctx, s, a, b, c, crowd, k);
  ctx.restore();
  if (s.n.tone > 0.04) inkPhoto(ctx, c, s.n.tone, k, m);
}

// The photo printed in the inks: its light becomes a way from one to the other.
function inkPhoto(ctx: Ctx, c: Inks, amount: number, k: number, m: number) {
  const x = Math.round(W * m * k);
  const y = Math.round(W * m * k);
  const w = Math.round(W * k) - 2 * x;
  const h = Math.round(H * k) - 2 * y;
  const img = ctx.getImageData(x, y, w, h);
  const d = img.data;
  const steps = [c.ground, c.ink, c.accent, c.mid].sort((p, q) => p[0] - q[0]);
  const map = new Uint8Array(256 * 3);
  for (let i = 0; i < 256; i++) {
    // More contrast in the middle, as in a print.
    const t = clamp(i / 255 + 0.12 * Math.sin((i / 255 - 0.5) * Math.PI * 2) * 0.5) * 3;
    const p = steps[Math.min(3, Math.floor(t))];
    const q = steps[Math.min(3, Math.floor(t) + 1)];
    map.set(labToRgb([lerp(p[0], q[0], t % 1), lerp(p[1], q[1], t % 1), lerp(p[2], q[2], t % 1)]), i * 3);
  }
  const mix = clamp(amount);
  for (let i = 0; i < d.length; i += 4) {
    const l = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
    for (let j = 0; j < 3; j++) d[i + j] += (map[l * 3 + j] - d[i + j]) * mix;
  }
  ctx.putImageData(img, x, y);
}

function cutPhoto(ctx: Ctx, s: Sketch, a: Source, b: Source, c: Inks, crowd: Crowd | null, scale: number) {
  const g = s.n;
  const r = random(s.seed);
  const ta = new Tone(a, g);
  const tb = new Tone(b, { ...g, x: 1 - g.x, zoom: g.zoom * 0.8 });
  if (s.rule in photos) return photos[s.rule as keyof typeof photos]({ ctx, a, b, ta, tb, g, c, r, scale, crowd });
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
  inset(m: number) {
    this.ctx.beginPath();
    this.ctx.rect(W * m, W * m, W * (1 - 2 * m), H - 2 * W * m);
    this.ctx.clip();
    this.ctx.translate(W * m, H * m);
    this.ctx.scale(1 - 2 * m, 1 - 2 * m);
  }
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
  private open = 0;
  inset(m: number) {
    this.parts.push(`<clipPath id="m"><rect x="${W * m}" y="${W * m}" width="${W * (1 - 2 * m)}" height="${H - 2 * W * m}"/></clipPath><g clip-path="url(#m)"><g transform="translate(${W * m} ${H * m}) scale(${1 - 2 * m})">`);
    this.open += 2;
  }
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
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W * 4}" height="${H * 4}">${this.parts.join("")}${"</g>".repeat(this.open)}</svg>`;
  }
}
