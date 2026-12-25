// Arrangements of the tray. A pattern gives every image a place for the current
// view (scroll, turn, zoom). The stage morphs between patterns by easing each
// image from where it is drawn now to where the pattern wants it, so a change
// can be interrupted by another one at any time.

import { chroma, hue } from "../colour";
import type { Library } from "../library";
import type { Taste } from "../taste";
import { clamp, lerp, smoothstep } from "../types";

export type PatternKey = "wall" | "spiral" | "cloud" | "colour" | "taste" | "saved";

export interface View {
  w: number; // tray width
  top: number; // first visible y
  h: number; // visible height
  a: number; // pattern-specific: scroll, flow or turn (px or index)
  b: number;
  z: number; // zoom
  touch: { x: number; y: number } | null; // hovering mouse
}

export interface Slot {
  x: number;
  y: number;
  w: number;
  alpha: number;
  fade: number; // 0..1 toward the paper: distance without transparency
  depth: number; // larger = drawn later
}

export interface Pattern {
  slot(i: number, v: View, out: Slot): void;
  limits(v: View): { a: [number, number]; b: [number, number] };
  wide: boolean; // two-finger zoom
}

const hidden = (out: Slot, v: View) => {
  out.x = v.w / 2;
  out.y = v.top + v.h / 2;
  out.w = 0;
  out.alpha = 0;
  out.fade = 0;
  out.depth = -1;
};

// ---- wall: a quiet masonry, best match first ------------------------------------

export function wall(aspects: number[], order: number[], width: number): Pattern {
  const side = 14;
  const gap = 8;
  const cols = Math.max(3, Math.min(9, Math.round(width / 150)));
  const cw = (width - side * 2 - gap * (cols - 1)) / cols;
  const heights = new Array(cols).fill(0);
  const place = new Map<number, [number, number]>();
  for (const i of order) {
    const c = heights.indexOf(Math.min(...heights));
    const h = cw / aspects[i];
    place.set(i, [side + c * (cw + gap) + cw / 2, heights[c] + h / 2]);
    heights[c] += h + gap;
  }
  const total = Math.max(0, ...heights);
  return {
    wide: false,
    slot(i, v, out) {
      const p = place.get(i);
      if (!p) return hidden(out, v);
      out.x = p[0];
      out.y = v.top + 10 + p[1] - v.a;
      out.w = cw;
      out.alpha = 1;
      out.fade = 0;
      out.depth = 0;
    },
    limits: (v) => ({ a: [0, Math.max(0, total + 110 - v.h)], b: [0, 0] }),
  };
}

// ---- spiral: a current of images in order of likeness ----------------------------

// One arm winds out from the image in the middle. Dragging moves the whole
// current: images travel along the arm into the middle, and those that have
// been in the middle pass through and are gone. The angle grows with the
// square root of the index, which keeps neighbours at the same distance both
// along the arm and across it.
export function spiral(aspects: number[], order: number[], width: number): Pattern {
  const rank = new Map(order.map((i, k) => [i, k]));
  const k = clamp(width / 390, 1, 1.6);
  const TIGHT = 12.5;
  const STEP = 28.5;
  const HOLE = 14.5; // indexes skipped around the large middle image
  return {
    wide: false,
    slot(i, v, out) {
      const at = rank.get(i);
      if (at === undefined) return hidden(out, v);
      const n = at - v.a;
      const past = clamp(-n);
      const ahead = Math.max(0, n);
      const size = (41 + 96 * Math.exp(-((ahead / 0.6) ** 1.5)) + 15 * Math.exp(-ahead / 6) * smoothstep(0, 1, ahead)) * k * (1 + past * 0.6);
      const turn = Math.sqrt(TIGHT * (ahead + HOLE)) + 1.1;
      const r = STEP * k * Math.sqrt(ahead + HOLE) * smoothstep(0, 1, ahead);
      out.x = v.w / 2 + Math.cos(turn) * r;
      out.y = v.top + v.h * 0.48 + Math.sin(turn) * r;
      out.w = size * clamp(Math.sqrt(aspects[i]), 0.74, 1.3);
      out.alpha = (1 - smoothstep(0.1, 0.9, past)) * (1 - smoothstep(120, 150, ahead));
      out.fade = 0;
      out.depth = -Math.abs(n) + past * 2;
    },
    limits: () => ({ a: [0, Math.max(0, order.length - 1)], b: [0, 0] }),
  };
}

// ---- cloud: the board in three dimensions ----------------------------------------

export function cloud(aspects: number[], lib: Library, order: number[]): Pattern {
  const allowed = new Set(order);
  return {
    wide: true,
    slot(i, v, out) {
      if (!allowed.has(i)) return hidden(out, v);
      const p = cloudPoint(lib.items[i].pos, v);
      out.x = p.x;
      out.y = p.y;
      out.w = 33 * p.scale * Math.sqrt(aspects[i]);
      out.alpha = 1;
      out.fade = 0.82 * (1 - smoothstep(0.12, 0.7, p.near));
      out.depth = p.near;
      bulge(out, v, 0.7 * smoothstep(0.35, 0.8, p.near));
    },
    limits: () => ({ a: [-Infinity, Infinity], b: [-420, 420] }),
  };
}

export function cloudPoint(pos: [number, number, number], v: View): { x: number; y: number; scale: number; near: number } {
  const yaw = v.a / 160;
  const pitch = v.b / 320;
  const [x0, y0, z0] = pos;
  const x1 = x0 * Math.cos(yaw) + z0 * Math.sin(yaw);
  const z1 = z0 * Math.cos(yaw) - x0 * Math.sin(yaw);
  const y1 = y0 * Math.cos(pitch) - z1 * Math.sin(pitch);
  const z2 = z1 * Math.cos(pitch) + y0 * Math.sin(pitch);
  const f = 2.6 / (2.6 - z2);
  const R = Math.min(v.w, v.h) * 0.47 * v.z;
  const wide = clamp(v.w / v.h, 1, 1.9);
  return { x: v.w / 2 + x1 * R * wide * f, y: v.top + v.h * 0.48 - y1 * R * f, scale: f * lerp(1, v.z, 0.6), near: clamp((z2 + 1) / 2) };
}

// Images near the middle (or under a mouse) grow, like a loupe over the cloud.
function bulge(out: Slot, v: View, gain: number) {
  const cx = v.touch?.x ?? v.w / 2;
  const cy = v.touch?.y ?? v.top + v.h * 0.48;
  const R = Math.min(v.w, v.h) * 0.36;
  const dx = out.x - cx;
  const dy = out.y - cy;
  const d = Math.hypot(dx, dy);
  if (d >= R) return;
  const u = d / R;
  const k = (1 - u) * (1 - u);
  const push = 1 + 0.55 * k;
  out.x = cx + dx * push;
  out.y = cy + dy * push;
  out.w *= 1 + gain * k * (v.touch ? 2 : 1);
  out.depth += k;
}

// ---- colour and taste: a plane that can be moved and zoomed ----------------------

interface Point {
  x: number;
  y: number;
  r: number;
}

// Push overlapping circles apart, keeping them close to where they belong.
function relax(points: Point[], steps: number, hold: number) {
  const home = points.map((p) => ({ x: p.x, y: p.y }));
  for (let s = 0; s < steps; s++) {
    for (let a = 0; a < points.length; a++) {
      for (let b = a + 1; b < points.length; b++) {
        const A = points[a];
        const B = points[b];
        const dx = B.x - A.x || 0.01 * (a - b);
        const dy = B.y - A.y || 0.01;
        const min = A.r + B.r;
        const d2 = dx * dx + dy * dy;
        if (d2 >= min * min) continue;
        const d = Math.sqrt(d2);
        const push = ((min - d) / d) * 0.5;
        A.x -= dx * push;
        A.y -= dy * push;
        B.x += dx * push;
        B.y += dy * push;
      }
    }
    points.forEach((p, i) => {
      p.x += (home[i].x - p.x) * hold;
      p.y += (home[i].y - p.y) * hold;
    });
  }
}

// On a tall screen the plane is a little taller than wide, to use the room.
export const tall = (v: View) => clamp(v.h / v.w, 1, 1.4);

function plane(points: Map<number, Point>, aspects: number[], strength: (i: number) => number, middle = 0.48): Pattern {
  let ext = 0;
  for (const p of points.values()) ext = Math.max(ext, Math.hypot(p.x, p.y) + p.r);
  return {
    wide: true,
    slot(i, v, out) {
      const p = points.get(i);
      if (!p) return hidden(out, v);
      const fit = (Math.min(v.w, v.h * 0.94) * 0.5) / ext;
      const s = fit * 1.18 * v.z;
      out.x = v.w / 2 + p.x * s - v.a;
      out.y = v.top + v.h * middle + p.y * s * tall(v) - v.b;
      out.w = p.r * 1.62 * s * Math.sqrt(aspects[i]);
      out.alpha = 1;
      out.fade = 1 - strength(i);
      out.depth = p.r / 100;
      if (v.touch) bulge(out, v, 0.8);
    },
    limits: (v) => {
      const m = Math.min(v.w, v.h) * 0.5 * v.z * 0.85;
      return { a: [-m, m], b: [-m, m] };
    },
  };
}

export function colour(aspects: number[], lib: Library, order: number[]): Pattern {
  const points = new Map<number, Point>();
  const list: Point[] = [];
  for (const i of order) {
    const read = lib.coloursOf(lib.items[i].id);
    if (!read) continue;
    // The most colourful patch that is not tiny decides the hue.
    const s = read.swatches.reduce((a, b) => (chroma(b.lab) * Math.sqrt(b.share) > chroma(a.lab) * Math.sqrt(a.share) ? b : a), read.swatches[0]);
    const c = Math.hypot(read.mean[1], read.mean[2]) * 0.6 + chroma(s.lab) * Math.sqrt(s.share);
    const t = (hue(s.lab) * Math.PI) / 180;
    const r = 60 + 420 * Math.min(1, c / 0.16);
    // Greys go to the middle, dark at the bottom, light at the top.
    const grey = 1 - smoothstep(0.015, 0.05, c);
    const p = { x: Math.cos(t) * r * (1 - grey) + grey * 0.5 * (read.sd[0] - 0.2) * 300, y: Math.sin(t) * r * (1 - grey) + grey * (0.62 - read.mean[0]) * 360, r: 27 };
    points.set(i, p);
    list.push(p);
  }
  relax(list, 70, 0.02);
  return plane(points, aspects, () => 1);
}

// Taste: the closer to the middle, the more someone is drawn to it.
export function tasteField(aspects: number[], lib: Library, taste: Taste, order: number[]): Pattern {
  const points = new Map<number, Point>();
  const list: Point[] = [];
  const strength = (i: number) => taste.affinity[i] ?? 0;
  const ranked = order.slice().sort((a, b) => strength(b) - strength(a));
  const some = taste.evidence > 0;
  ranked.forEach((i, k) => {
    const s = strength(i);
    const it = lib.items[i];
    const t = Math.atan2(it.pos[1], it.pos[0]) + it.pos[2] * 0.8;
    // Rank and strength together: a clear like is near the middle, and a
    // board without signals is an even ring.
    const rank = k / ranked.length;
    const r = some ? 420 * Math.sqrt(rank) * lerp(1, 0.55, clamp(s)) + 90 * clamp(-s) : 250 + 150 * rank;
    const p = { x: Math.cos(t) * r, y: Math.sin(t) * r, r: 17 + 42 * clamp(s) ** 1.2 };
    points.set(i, p);
    list.push(p);
  });
  relax(list, 60, 0.012);
  return plane(points, aspects, (i) => (some ? lerp(0.28, 1, smoothstep(-0.25, 0.3, strength(i))) : 0.8));
}
