// A direction at work. Each piece is drawn on a plain canvas from the same
// system: colour roles, type, corners, the tile, the material on its own and
// the subject cut out. The same code draws the preview and the export, so a
// piece can be saved at any size.

import { labToRgb, rgbToLab, type Lab } from "../colour";
import type { System } from "../system";
import { clamp, lerp } from "../types";
import { FAMILY } from "./fonts";

export interface Art {
  tile: HTMLCanvasElement;
  matter: HTMLCanvasElement;
  subject: HTMLCanvasElement;
  box: { x: number; y: number; w: number; h: number }; // of the subject, 0..1
  clear: boolean; // the subject is a shape that can stand alone
  light: number; // mean lightness of the subject, 0..1
}

export interface Words {
  title: string;
  line: string;
  traits: string[];
}

export interface Kit {
  s: System;
  art: Art;
  words: Words;
  bare: boolean; // export without the frame of the preview
}

type Ctx = CanvasRenderingContext2D;

export interface Piece {
  key: string;
  name: string;
  w: number;
  h: number;
  radius: number; // corner of the preview
  scale: number; // export factor
  draw(c: Ctx, k: Kit): void;
}

export function subjectBox(c: HTMLCanvasElement): { box: Art["box"]; share: number; light: number } {
  const n = 64;
  const s = document.createElement("canvas");
  s.width = s.height = n;
  const x = s.getContext("2d", { willReadFrequently: true })!;
  x.drawImage(c, 0, 0, n, n);
  const px = x.getImageData(0, 0, n, n).data;
  let l = n, t = n, r = 0, b = 0, a = 0, light = 0;
  for (let i = 0; i < n * n; i++) {
    const v = px[i * 4 + 3];
    a += v / 255;
    light += (v / 255) * rgbToLab(px[i * 4], px[i * 4 + 1], px[i * 4 + 2])[0];
    if (v < 100) continue;
    const X = i % n;
    const Y = Math.floor(i / n);
    l = Math.min(l, X);
    r = Math.max(r, X + 1);
    t = Math.min(t, Y);
    b = Math.max(b, Y + 1);
  }
  if (r <= l || b <= t) return { box: { x: 0, y: 0, w: 1, h: 1 }, share: 0, light: 0.5 };
  return { box: { x: l / n, y: t / n, w: (r - l) / n, h: (b - t) / n }, share: a / (n * n), light: light / Math.max(a, 1e-6) };
}

// ---- drawing helpers ----------------------------------------------------------------

const css = (lab: Lab, a = 1) => {
  const [r, g, b] = labToRgb(lab);
  return a >= 1 ? `rgb(${r} ${g} ${b})` : `rgb(${r} ${g} ${b} / ${a})`;
};

function box(c: Ctx, x: number, y: number, w: number, h: number, r: number, fill: string) {
  c.beginPath();
  c.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
  c.fillStyle = fill;
  c.fill();
}

// An image that covers a rectangle. zoom > 1 shows a detail around (fx, fy).
function cover(c: Ctx, img: HTMLCanvasElement, x: number, y: number, w: number, h: number, r = 0, zoom = 1, fx = 0.5, fy = 0.5) {
  c.save();
  c.beginPath();
  c.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
  c.clip();
  const side = Math.min(img.width / w, img.height / h) / zoom;
  const sw = w * side;
  const sh = h * side;
  c.drawImage(img, clamp(fx * img.width - sw / 2, 0, img.width - sw), clamp(fy * img.height - sh / 2, 0, img.height - sh), sw, sh, x, y, w, h);
  c.restore();
}

// The cut-out subject inside a rectangle, whole, with a shadow.
function subject(c: Ctx, k: Kit, x: number, y: number, w: number, h: number, shadow = 1, turn = 0) {
  const { box: b, subject: img } = k.art;
  const a = (b.w * img.width) / (b.h * img.height);
  const dw = Math.min(w, h * a);
  const dh = dw / a;
  c.save();
  c.translate(x + w / 2, y + h / 2);
  c.rotate(turn);
  if (shadow) {
    const s = c.getTransform().a;
    c.shadowColor = `rgb(0 0 0 / ${(k.s.colours.dark ? 0.55 : 0.26) * shadow})`;
    c.shadowBlur = dw * 0.09 * s;
    c.shadowOffsetY = dw * 0.045 * s;
  }
  c.drawImage(img, b.x * img.width, b.y * img.height, b.w * img.width, b.h * img.height, -dw / 2, -dh / 2, dw, dh);
  c.restore();
}

// The first colour the subject stands out from, or the best of them.
function behind(k: Kit, list: Lab[]): Lab {
  const away = (c: Lab) => Math.abs(c[0] - k.art.light);
  return list.find((c) => away(c) > 0.26) ?? list.reduce((a, b) => (away(b) > away(a) ? b : a));
}

// Art for a frame: the cut-out on its ground when it is a clear shape, or else
// the whole tile.
function hero(c: Ctx, k: Kit, x: number, y: number, w: number, h: number, r: number) {
  if (!k.art.clear) return cover(c, k.art.tile, x, y, w, h, r);
  const C = k.s.colours;
  box(c, x, y, w, h, r, css(behind(k, [C.second, C.accent, C.surface, C.ink])));
  const p = Math.min(w, h) * 0.12;
  c.save();
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  c.clip();
  subject(c, k, x + p, y + p, w - 2 * p, h - 2 * p);
  c.restore();
}

interface TextStyle {
  size: number;
  colour: string;
  align?: CanvasTextAlign;
  width?: number;
  lines?: number;
}

const say = (k: Kit, text: string) => (k.s.type.upper ? text.toUpperCase() : text);

function setDisplay(c: Ctx, k: Kit, size: number) {
  const t = k.s.type;
  c.font = `${t.weight} ${size}px ${FAMILY[t.display]}`;
  c.letterSpacing = `${(t.tracking * size).toFixed(2)}px`;
}

function wrap(c: Ctx, text: string, width: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const w of text.split(/\s+/)) {
    const next = line ? `${line} ${w}` : w;
    if (line && c.measureText(next).width > width) {
      out.push(line);
      line = w;
    } else line = next;
  }
  if (line) out.push(line);
  return out;
}

// A headline as large as it can be in a box. Returns the height it used.
function headline(c: Ctx, k: Kit, text: string, x: number, y: number, w: number, h: number, o: { max: number; colour: string; align?: CanvasTextAlign; bottom?: boolean; lines?: number }): number {
  const t = k.s.type;
  const words = say(k, text);
  let size = o.max * Math.min(1.25, t.scale);
  let lines: string[] = [];
  for (let i = 0; i < 40; i++) {
    setDisplay(c, k, size);
    lines = wrap(c, words, w);
    const wide = Math.max(...lines.map((l) => c.measureText(l).width));
    if (wide <= w && lines.length * size * t.leading <= h && lines.length <= (o.lines ?? 3)) break;
    size *= 0.94;
  }
  const lh = size * t.leading;
  const used = lines.length * lh;
  c.fillStyle = o.colour;
  c.textAlign = o.align ?? "left";
  c.textBaseline = "alphabetic";
  const ax = o.align === "center" ? x + w / 2 : o.align === "right" ? x + w : x;
  const top = o.bottom ? y + h - used : y;
  lines.forEach((l, i) => c.fillText(l, ax, top + size * 0.8 + i * lh));
  c.letterSpacing = "0px";
  return used;
}

function text(c: Ctx, k: Kit, str: string, x: number, y: number, o: TextStyle & { weight?: number; mono?: boolean }) {
  c.font = `${o.weight ?? 500} ${o.size}px ${FAMILY[o.mono ? "mono" : k.s.type.text]}`;
  c.letterSpacing = o.mono ? "0px" : `${(-0.012 * o.size).toFixed(2)}px`;
  c.fillStyle = o.colour;
  c.textAlign = o.align ?? "left";
  c.textBaseline = "alphabetic";
  const lines = o.width ? wrap(c, str, o.width).slice(0, o.lines ?? 3) : [str];
  lines.forEach((l, i) => c.fillText(l, x, y + i * o.size * 1.38));
  c.letterSpacing = "0px";
  return lines.length * o.size * 1.38;
}

function lift(c: Ctx, k: Kit, amount: number, draw: () => void) {
  const s = c.getTransform().a;
  c.save();
  c.shadowColor = `rgb(0 0 0 / ${k.s.colours.dark ? 0.5 : 0.1 + 0.16 * k.s.relief})`;
  c.shadowBlur = amount * 2.4 * s;
  c.shadowOffsetY = amount * s;
  draw();
  c.restore();
}

function button(c: Ctx, k: Kit, label: string, x: number, y: number, w: number, h: number, kind: "main" | "plain" | "line" = "main") {
  const C = k.s.colours;
  const r = k.s.radius >= 20 ? h / 2 : k.s.radius * 0.6;
  if (kind === "line") {
    c.beginPath();
    c.roundRect(x + 0.75, y + 0.75, w - 1.5, h - 1.5, r);
    c.strokeStyle = css(C.ink);
    c.lineWidth = 1.5;
    c.stroke();
  } else if (kind === "main") lift(c, k, 2 + 5 * k.s.relief, () => box(c, x, y, w, h, r, css(C.accent)));
  else box(c, x, y, w, h, r, css(C.surface));
  text(c, k, label, x + w / 2, y + h / 2 + h * 0.12, { size: h * 0.34, weight: 600, colour: css(kind === "main" ? C.onAccent : C.ink), align: "center" });
}

const short = (s: string) => s.split(" ")[0];

// ---- pieces -------------------------------------------------------------------------

const poster: Piece = {
  key: "poster", name: "Poster", w: 600, h: 800, radius: 6, scale: 3,
  draw(c, k) {
    const { s, art, words } = k;
    const C = s.colours;
    const m = 34;
    if (art.clear) {
      // The headline is behind the subject.
      const field = behind(k, s.density > 0.5 ? [C.accent, C.ground, C.ink] : [C.ground, C.accent, C.ink]);
      c.fillStyle = css(field);
      c.fillRect(0, 0, 600, 800);
      const ink = css(field === C.accent ? C.onAccent : field === C.ink ? C.ground : C.ink);
      headline(c, k, words.title, m, 78, 600 - 2 * m, 330, { max: 190, colour: ink, lines: 3 });
      subject(c, k, 50, 210, 500, 470, 1.2);
      text(c, k, words.line, m, 738, { size: 14.5, colour: ink, width: 270, lines: 3 });
      text(c, k, words.traits[0] ?? "", 600 - m, 738, { size: 14.5, colour: ink, align: "right" });
      text(c, k, words.traits[1] ?? "", 600 - m, 758, { size: 14.5, colour: ink, align: "right" });
      text(c, k, "2026", 600 - m, 46, { size: 14.5, colour: ink, align: "right" });
      text(c, k, "No. 1", m, 46, { size: 14.5, colour: ink });
    } else {
      c.fillStyle = css(C.ground);
      c.fillRect(0, 0, 600, 800);
      cover(c, art.tile, 0, 0, 600, 560);
      headline(c, k, words.title, m, 590, 600 - 2 * m, 130, { max: 118, colour: css(C.ink), lines: 2 });
      text(c, k, words.line, m, 756, { size: 14.5, colour: css(C.muted), width: 380, lines: 2 });
      text(c, k, "2026", 600 - m, 756, { size: 14.5, colour: css(C.muted), align: "right" });
    }
  },
};

const app: Piece = {
  key: "app", name: "App", w: 390, h: 844, radius: 48, scale: 3,
  draw(c, k) {
    const { s, art, words } = k;
    const C = s.colours;
    const r = s.radius;
    c.fillStyle = css(C.ground);
    c.fillRect(0, 0, 390, 844);
    text(c, k, "9:41", 40, 36, { size: 16, weight: 600, colour: css(C.ink) });
    box(c, 318, 25, 26, 12, 4, css(C.ink));
    box(c, 298, 25, 14, 12, 3, css(C.ink));
    const used = headline(c, k, words.title, 20, 74, 280, 84, { max: 42, colour: css(C.ink), lines: 2 });
    box(c, 330, 70, 40, 40, 20, css(C.surface));
    cover(c, art.matter, 334, 74, 32, 32, 16, 2);
    const top = 74 + used + 22;
    lift(c, k, 5 + 9 * s.relief, () => box(c, 20, top, 350, 300, r, css(C.surface)));
    hero(c, k, 20, top, 350, 300, r);
    // Chips.
    let x = 20;
    const cy = top + 322;
    words.traits.slice(0, 3).forEach((t, i) => {
      const label = short(t);
      c.font = `600 13px ${FAMILY[s.type.text]}`;
      const w = c.measureText(label).width + 28;
      box(c, x, cy, w, 34, r >= 20 ? 17 : r * 0.5, css(i === 0 ? C.ink : C.surface));
      text(c, k, label, x + 14, cy + 22, { size: 13, weight: 600, colour: css(i === 0 ? C.ground : C.ink) });
      x += w + 8;
    });
    // Rows.
    const spots: [number, number][] = [[0.3, 0.3], [0.7, 0.45], [0.45, 0.75]];
    const rows = 844 - 178 - (cy + 52) > 130 ? 2 : 1;
    for (let i = 0; i < rows; i++) {
      const y = cy + 52 + i * 68;
      cover(c, i % 2 ? art.tile : art.matter, 20, y, 54, 54, r * 0.55, 2.4, ...spots[i]);
      text(c, k, words.traits[i] ?? words.title, 88, y + 24, { size: 15.5, weight: 600, colour: css(C.ink) });
      text(c, k, words.traits[(i + 2) % 4] ?? "", 88, y + 43, { size: 13, colour: css(C.muted) });
      c.fillStyle = css(C.line);
      if (i < rows - 1) c.fillRect(88, y + 60.5, 282, 1);
    }
    button(c, k, "Continue", 20, 844 - 150, 350, 54);
    // Tab bar.
    c.fillStyle = css(C.surface);
    c.fillRect(0, 844 - 78, 390, 78);
    c.fillStyle = css(C.line);
    c.fillRect(0, 844 - 78, 390, 1);
    for (let i = 0; i < 4; i++) {
      const cx = 56 + i * 93;
      c.strokeStyle = c.fillStyle = css(i === 0 ? C.accent : C.muted);
      c.lineWidth = 2;
      c.beginPath();
      if (i === 0) c.roundRect(cx - 10, 844 - 58, 20, 20, Math.min(7, r * 0.35));
      else if (i === 1) c.arc(cx, 844 - 48, 9, 0, 7);
      else if (i === 2) {
        c.moveTo(cx - 9, 844 - 54);
        c.lineTo(cx + 9, 844 - 54);
        c.moveTo(cx - 9, 844 - 42);
        c.lineTo(cx + 9, 844 - 42);
      } else c.arc(cx, 844 - 48, 9, 0.6, 5.7);
      if (i === 0) c.fill();
      else c.stroke();
    }
    box(c, 128, 844 - 13, 134, 5, 3, css(C.ink));
  },
};

const lock: Piece = {
  key: "lock", name: "Wallpaper", w: 390, h: 844, radius: 48, scale: 3,
  draw(c, k) {
    const { s, art } = k;
    const C = s.colours;
    if (art.clear) {
      cover(c, art.matter, 0, 0, 390, 844, 0, 1.15);
      c.fillStyle = css(behind(k, [C.ground, C.second, C.accent]), 0.88);
      c.fillRect(0, 0, 390, 844);
      subject(c, k, 22, 330, 346, 380, 1.3);
    } else cover(c, art.tile, 0, 0, 390, 844);
    if (k.bare) return; // saved as a clean wallpaper
    const onArt = !art.clear;
    const ink = onArt ? "rgb(255 255 255 / 0.95)" : css(C.ink);
    if (onArt) {
      const g = c.createLinearGradient(0, 0, 0, 330);
      g.addColorStop(0, "rgb(0 0 0 / 0.38)");
      g.addColorStop(1, "rgb(0 0 0 / 0)");
      c.fillStyle = g;
      c.fillRect(0, 0, 390, 330);
    }
    text(c, k, "Friday 25 December", 195, 104, { size: 18, weight: 600, colour: ink, align: "center" });
    setDisplay(c, k, 96 * Math.min(1.15, s.type.scale));
    c.textAlign = "center";
    c.fillStyle = ink;
    c.fillText("9:41", 195, 200);
    c.letterSpacing = "0px";
    for (const x of [58, 332]) box(c, x - 25, 756, 50, 50, 25, onArt ? "rgb(0 0 0 / 0.35)" : css(C.ink, 0.1));
    box(c, 128, 831, 134, 5, 3, ink);
  },
};

const web: Piece = {
  key: "web", name: "Website", w: 1200, h: 780, radius: 16, scale: 2,
  draw(c, k) {
    const { s, art, words } = k;
    const C = s.colours;
    c.fillStyle = css(C.ground);
    c.fillRect(0, 0, 1200, 780);
    const m = 56;
    cover(c, art.matter, m, 38, 26, 26, s.radius >= 20 ? 13 : 5, 2);
    text(c, k, words.title, m + 38, 57, { size: 18, weight: 600, colour: css(C.ink) });
    ["Work", "Studio", "Journal"].forEach((t, i) => text(c, k, t, 850 + i * 94, 57, { size: 16, colour: css(C.muted), align: "right" }));
    button(c, k, "Start", 1072, 30, 72, 42, "line");
    hero(c, k, 620, 108, 524, 432, s.radius * 1.3);
    headline(c, k, words.title, m, 150, 540, 250, { max: 116, colour: css(C.ink), lines: 3 });
    text(c, k, words.line, m, 440, { size: 20, colour: css(C.muted), width: 420, lines: 2 });
    button(c, k, "See the work", m, 486, 172, 54);
    button(c, k, "About", m + 186, 486, 112, 54, "plain");
    c.fillStyle = css(C.line);
    c.fillRect(m, 584, 1200 - 2 * m, 1);
    const w = (1200 - 2 * m - 48) / 3;
    [0, 1, 2].forEach((i) => {
      const x = m + i * (w + 24);
      cover(c, i === 1 ? art.tile : art.matter, x, 612, w, 112, s.radius * 0.8, i === 1 ? 2.2 : 1.5, 0.3 + i * 0.2, 0.35 + i * 0.12);
      text(c, k, words.traits[i] ?? "", x, 752, { size: 16, weight: 600, colour: css(C.ink) });
    });
  },
};

const icons: Piece = {
  key: "icon", name: "Icon", w: 760, h: 760, radius: 40, scale: 2,
  draw(c, k) {
    const { s, art } = k;
    const C = s.colours;
    cover(c, art.matter, 0, 0, 760, 760, 0, 1);
    c.fillStyle = css(C.ground, 0.86);
    c.fillRect(0, 0, 760, 760);
    const R = lerp(0.12, 0.28, clamp(s.radius / 24));
    const at = (x: number, y: number, d: number, kind: number) => {
      lift(c, k, d * 0.035 + d * 0.05 * s.relief, () => box(c, x, y, d, d, d * R, css(C.surface)));
      if (kind === 0) cover(c, art.tile, x, y, d, d, d * R);
      const fill = kind === 1 ? C.accent : kind === 3 ? C.ink : kind === 4 ? C.surface : C.second;
      // A colour that would swallow the subject gives way to one that does not.
      const back = art.clear && Math.abs(fill[0] - art.light) < 0.2 ? behind(k, [C.accent, C.second, C.surface, C.ground, C.ink]) : fill;
      if (kind !== 0) box(c, x, y, d, d, d * R, css(back));
      if (kind !== 0) {
        if (art.clear) subject(c, k, x + d * 0.17, y + d * 0.17, d * 0.66, d * 0.66, 0.8);
        else {
          setDisplay(c, k, d * 0.62);
          c.textAlign = "center";
          c.fillStyle = css(kind === 1 ? C.onAccent : kind === 3 ? C.ground : C.ink);
          c.fillText(say(k, k.words.title).charAt(0), x + d / 2, y + d * 0.72);
          c.letterSpacing = "0px";
        }
      }
    };
    at(70, 70, 400, 0);
    at(510, 70, 180, 1);
    at(510, 290, 180, art.clear ? 2 : 0);
    at(70, 510, 180, 3);
    at(290, 510, 180, 4);
    at(510, 510, 84, art.clear ? 2 : 0);
    at(606, 510, 84, 1);
    at(510, 606, 84, 4);
    at(606, 606, 84, 3);
  },
};

const card: Piece = {
  key: "card", name: "Card", w: 900, h: 640, radius: 24, scale: 2,
  draw(c, k) {
    const { s, art, words } = k;
    const C = s.colours;
    c.fillStyle = css([lerp(C.ground[0], C.dark ? 0.32 : 0.8, 0.55), C.ground[1], C.ground[2]]);
    c.fillRect(0, 0, 900, 640);
    const w = 480;
    const h = 280;
    const r = s.radius * 0.6;
    // Front: the material, with the name in it.
    c.save();
    c.translate(300, 232);
    c.rotate(-0.09);
    lift(c, k, 16, () => box(c, -w / 2, -h / 2, w, h, r, css(C.surface)));
    cover(c, art.matter, -w / 2, -h / 2, w, h, r, 1);
    if (!art.clear) cover(c, art.tile, -w / 2, -h / 2, w, h, r);
    c.restore();
    // Back: the plain side.
    c.save();
    c.translate(580, 420);
    c.rotate(0.05);
    lift(c, k, 20, () => box(c, -w / 2, -h / 2, w, h, r, css(C.surface)));
    headline(c, k, words.title, -w / 2 + 28, -h / 2 + 26, 300, 110, { max: 50, colour: css(C.ink), lines: 2 });
    cover(c, art.matter, w / 2 - 78, -h / 2 + 28, 50, 50, s.radius >= 20 ? 25 : r * 0.5, 2.5, 0.6, 0.4);
    text(c, k, "Creative direction", -w / 2 + 28, h / 2 - 72, { size: 15, weight: 600, colour: css(C.ink) });
    text(c, k, "hello@studio.com", -w / 2 + 28, h / 2 - 50, { size: 15, colour: css(C.muted) });
    text(c, k, "+00 000 000 000", -w / 2 + 28, h / 2 - 28, { size: 15, colour: css(C.muted) });
    box(c, w / 2 - 78, h / 2 - 40, 50, 12, 6, css(C.accent));
    c.restore();
  },
};

const pack: Piece = {
  key: "pack", name: "Pack", w: 700, h: 860, radius: 24, scale: 2,
  draw(c, k) {
    const { s, art, words } = k;
    const C = s.colours;
    c.fillStyle = css(art.clear ? C.ground : [lerp(C.ground[0], 0.85, 0.2), C.ground[1], C.ground[2]]);
    c.fillRect(0, 0, 700, 860);
    // A carton seen a little from the side: front, side and lid.
    const x = 130, y = 176, w = 340, h = 540, d = 100, up = 52;
    c.save();
    c.shadowColor = `rgb(0 0 0 / ${C.dark ? 0.6 : 0.3})`;
    c.shadowBlur = 70 * c.getTransform().a;
    c.shadowOffsetY = 34 * c.getTransform().a;
    c.shadowOffsetX = -14 * c.getTransform().a;
    c.fillStyle = css(C.accent);
    c.fillRect(x, y, w, h);
    c.restore();
    const face = (fn: () => void, a: number, b: number, e: number, f: number, tx: number, ty: number) => {
      c.save();
      c.transform(a, b, e, f, tx, ty);
      fn();
      c.restore();
    };
    face(() => {
      cover(c, art.matter, 0, 0, w, h, 0, 1);
      const m = 26;
      if (art.clear) {
        const fill = behind(k, [C.accent, C.second, C.surface, C.ground]);
        box(c, m, m, w - 2 * m, h * 0.56, s.radius * 0.5, css(fill));
        subject(c, k, m + 24, m + 24, w - 2 * m - 48, h * 0.56 - 48, 0.9);
        box(c, m, h * 0.64, w - 2 * m, h * 0.3, s.radius * 0.5, css(C.ground));
      } else {
        cover(c, art.tile, 0, 0, w, h * 0.6);
        c.fillStyle = css(C.ground);
        c.fillRect(0, h * 0.6, w, h * 0.4);
      }
      headline(c, k, words.title, m + 18, h * 0.64 + 16, w - 2 * m - 36, 88, { max: 48, colour: css(C.ink), lines: 2 });
      text(c, k, words.traits.slice(0, 2).join(", "), m + 18, h * 0.94 - 18, { size: 13, colour: css(C.muted), width: w - 2 * m - 36, lines: 1 });
    }, 1, 0, 0, 1, x, y);
    face(() => {
      cover(c, art.matter, 0, 0, d, h, 0, 1, 0.8);
      c.fillStyle = "rgb(0 0 0 / 0.3)";
      c.fillRect(0, 0, d, h);
      c.save();
      c.translate(d / 2 + 8, h - 28);
      c.rotate(-Math.PI / 2);
      setDisplay(c, k, 26);
      c.fillStyle = "rgb(255 255 255 / 0.92)";
      c.textAlign = "left";
      c.fillText(say(k, words.title), 0, 0);
      c.letterSpacing = "0px";
      c.restore();
    }, 1, -up / d, 0, 1, x + w, y);
    face(() => {
      cover(c, art.matter, 0, 0, w, up, 0, 1, 0.5, 0.2);
      c.fillStyle = "rgb(255 255 255 / 0.22)";
      c.fillRect(0, 0, w, up);
    }, 1, 0, d / up, -1, x, y);
  },
};

const coverArt: Piece = {
  key: "cover", name: "Cover", w: 720, h: 720, radius: 8, scale: 3,
  draw(c, k) {
    const { s, art, words } = k;
    const C = s.colours;
    cover(c, art.tile, 0, 0, 720, 720);
    // The label is a sticker, so the picture stays whole.
    const r = 84;
    c.save();
    c.translate(720 - r - 34, 720 - r - 34);
    c.rotate(0.14);
    lift(c, k, 6, () => {
      if (s.radius > 9) box(c, -r, -r, 2 * r, 2 * r, r, css(C.accent));
      else box(c, -r * 1.2, -r * 0.62, r * 2.4, r * 1.24, s.radius, css(C.accent));
    });
    headline(c, k, words.title, -r * 0.78, -r * 0.36, r * 1.56, r * 0.72, { max: 34, colour: css(C.onAccent), align: "center", lines: 2 });
    c.restore();
  },
};

const kit: Piece = {
  key: "kit", name: "Interface kit", w: 760, h: 980, radius: 28, scale: 2,
  draw(c, k) {
    const { s, art, words } = k;
    const C = s.colours;
    const r = s.radius;
    c.fillStyle = css(C.ground);
    c.fillRect(0, 0, 760, 980);
    const m = 44;
    // Type.
    setDisplay(c, k, 190 * Math.min(1.1, s.type.scale));
    c.fillStyle = css(C.ink);
    c.textAlign = "left";
    c.fillText("Aa", m - 6, 208);
    c.letterSpacing = "0px";
    headline(c, k, words.title, 372, 70, 344, 88, { max: 42, colour: css(C.ink), lines: 2 });
    text(c, k, words.line, 372, 190, { size: 15.5, colour: css(C.muted), width: 330, lines: 3 });
    // Colour.
    const roles: [Lab, Lab][] = [[C.ground, C.ink], [C.surface, C.ink], [C.ink, C.ground], [C.accent, C.onAccent], [C.second, C.ink]];
    const w = (760 - 2 * m - 4 * 10) / 5;
    roles.forEach(([lab, on], i) => {
      const x = m + i * (w + 10);
      box(c, x, 268, w, 110, r * 0.8, css(lab));
      if (i < 2) {
        c.beginPath();
        c.roundRect(x + 0.5, 268.5, w - 1, 109, r * 0.8);
        c.strokeStyle = css(C.line);
        c.lineWidth = 1;
        c.stroke();
      }
      const [R, G, B] = labToRgb(lab);
      text(c, k, `#${[R, G, B].map((v) => v.toString(16).padStart(2, "0")).join("")}`, x + 12, 362, { size: 12, mono: true, colour: css(on) });
    });
    // Controls.
    button(c, k, "Primary", m, 414, 170, 56);
    button(c, k, "Second", m + 184, 414, 150, 56, "line");
    button(c, k, "Plain", m + 348, 414, 120, 56, "plain");
    const tx = 760 - m - 70;
    box(c, tx, 424, 70, 38, r > 6 ? 19 : 5, css(C.accent));
    lift(c, k, 2, () => box(c, tx + 36, 428, 30, 30, r > 6 ? 15 : 3, css(C.onAccent)));
    // Field.
    box(c, m, 496, 330, 58, r * 0.6, css(C.surface));
    c.beginPath();
    c.roundRect(m + 0.75, 496.75, 328.5, 56.5, r * 0.6);
    c.strokeStyle = css(C.ink);
    c.lineWidth = 1.5;
    c.stroke();
    text(c, k, words.traits[0] ?? "Search", m + 20, 531, { size: 17, colour: css(C.ink) });
    // Slider.
    box(c, 420, 522, 296, 6, 3, css(C.line));
    box(c, 420, 522, 176, 6, 3, css(C.accent));
    lift(c, k, 3, () => box(c, 582, 511, 28, 28, r > 6 ? 14 : 4, css(C.surface)));
    // Cards.
    const cw = (760 - 2 * m - 16) / 2;
    const cy = 588;
    lift(c, k, 5 + 10 * s.relief, () => box(c, m, cy, cw, 346, r, css(C.surface)));
    hero(c, k, m, cy, cw, 214, r);
    text(c, k, words.title, m + 20, cy + 252, { size: 20, weight: 600, colour: css(C.ink), width: cw - 40, lines: 1 });
    text(c, k, words.traits.slice(0, 2).join(", "), m + 20, cy + 278, { size: 15, colour: css(C.muted), width: cw - 40, lines: 2 });
    const x2 = m + cw + 16;
    lift(c, k, 5 + 10 * s.relief, () => box(c, x2, cy, cw, 165, r, css(C.accent)));
    headline(c, k, words.traits[0] ?? words.title, x2 + 22, cy + 24, cw - 44, 116, { max: 46, colour: css(C.onAccent), lines: 2 });
    cover(c, art.matter, x2, cy + 181, cw, 165, r, 1.3);
  },
};

const pattern: Piece = {
  key: "pattern", name: "Pattern", w: 720, h: 720, radius: 16, scale: 3,
  draw(c, k) {
    const { s, art } = k;
    const C = s.colours;
    if (!art.clear) {
      for (let i = 0; i < 9; i++) {
        c.save();
        const x = (i % 3) * 240;
        const y = Math.floor(i / 3) * 240;
        c.translate(x + 120, y + 120);
        // Turned and mirrored, so the edges meet.
        c.scale(i % 2 ? -1 : 1, Math.floor(i / 3) % 2 ? -1 : 1);
        c.drawImage(art.tile, -120, -120, 240, 240);
        c.restore();
      }
      return;
    }
    const n = s.density > 0.5 ? 4 : 3;
    const d = 720 / n;
    const fills = [C.ground, C.accent, C.surface, C.second, C.ink];
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const f = (x * 2 + y * 3) % 5;
        c.fillStyle = css(Math.abs(fills[f][0] - art.light) < 0.16 ? behind(k, fills) : fills[f]);
        c.fillRect(x * d, y * d, d + 1, d + 1);
        const turn = s.type.upper ? 0 : ((x + y) % 4) * (Math.PI / 2) * (art.box.w / art.box.h > 1.8 || art.box.h / art.box.w > 1.8 ? 0 : 1);
        subject(c, k, x * d + d * 0.14, y * d + d * 0.14, d * 0.72, d * 0.72, 0.5, turn);
      }
    }
  },
};

const slide: Piece = {
  key: "slide", name: "Slide", w: 1280, h: 720, radius: 14, scale: 1.5,
  draw(c, k) {
    const { s, art, words } = k;
    const C = s.colours;
    c.fillStyle = css(C.ground);
    c.fillRect(0, 0, 1280, 720);
    if (art.clear) {
      cover(c, art.matter, 760, 0, 520, 720, 0, 1);
      c.fillStyle = css(C.accent, 0.35);
      c.fillRect(760, 0, 520, 720);
      subject(c, k, 700, 110, 520, 500, 1.2);
    } else cover(c, art.tile, 700, 0, 580, 720);
    headline(c, k, words.title, 64, 200, 590, 330, { max: 150, colour: css(C.ink), bottom: true, lines: 3 });
    text(c, k, words.line, 64, 590, { size: 23, colour: css(C.muted), width: 500, lines: 2 });
    text(c, k, "Portfolio", 64, 80, { size: 20, weight: 600, colour: css(C.ink) });
    text(c, k, "2026", 64 + 120, 80, { size: 20, colour: css(C.muted) });
  },
};

export const PIECES: Piece[] = [poster, app, icons, web, coverArt, pack, card, lock, kit, pattern, slide];

export function render(piece: Piece, kitData: Kit, canvas: HTMLCanvasElement, factor: number) {
  canvas.width = Math.round(piece.w * factor);
  canvas.height = Math.round(piece.h * factor);
  const c = canvas.getContext("2d")!;
  c.setTransform(factor, 0, 0, factor, 0, 0);
  c.imageSmoothingQuality = "high";
  piece.draw(c, kitData);
}
