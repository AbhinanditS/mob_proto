// The parts someone has found, on one sheet: each with its name, its example,
// the images that have it too, and its colours. Something to work from.

import { readColours, hex } from "../colour";
import { store } from "../store";
import { play } from "./state";
import type { Wall } from "./wall";

const W = 2400;
const M = 110; // margin
const GAP = 22;
const COLS = 7;

export async function drawSheet(wall: Wall): Promise<File> {
  const rows = play.kept.map((p) => ({ p, list: wall.bestOf(p.id, 12) })).filter((r) => r.list.length);
  if (rows.length === 0) throw new Error("No details yet");
  const c = (W - M * 2 - GAP * (COLS - 1)) / COLS;
  const big = c * 2 + GAP;
  const head = 128;
  const each = head + big + 96;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = M * 2 + each * rows.length - 96;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, W, canvas.height);
  ctx.imageSmoothingQuality = "high";
  const font = getComputedStyle(document.body).fontFamily;
  const load = (src: string) =>
    new Promise<HTMLImageElement | null>((ok) => {
      const el = new Image();
      el.onload = () => ok(el);
      el.onerror = () => ok(null);
      el.src = src;
    });

  for (const [k, { p, list }] of rows.entries()) {
    const top = M + k * each;
    const about = play.about.get(p.id);
    ctx.fillStyle = "#222";
    ctx.textBaseline = "alphabetic";
    ctx.font = `600 64px ${font}`;
    ctx.letterSpacing = "-1.6px";
    ctx.fillText(p.name || about?.name || `Detail ${k + 1}`, M, top + 62, W * 0.55);

    // The first example is large; the others follow in two rows.
    const spots = [...p.yes.map((s) => ({ ...s, sure: 1 })), ...list.filter((m) => !p.yes.some((s) => s.ref === m.ref))].slice(0, 1 + (COLS - 2) * 2);
    const images = await Promise.all(spots.map((s) => load(store.lib.get(s.ref)!.thumb)));
    const tone = document.createElement("canvas");
    tone.width = tone.height = 48;
    const tc = tone.getContext("2d", { willReadFrequently: true })!;
    spots.forEach((s, i) => {
      const el = images[i];
      if (!el) return;
      const size = i ? c : big;
      const x = i ? M + big + GAP + ((i - 1) % (COLS - 2)) * (c + GAP) : M;
      const y = top + head + (i ? Math.floor((i - 1) / (COLS - 2)) * (c + GAP) : 0);
      const h = Math.min(el.naturalHeight, el.naturalWidth, el.naturalHeight * s.r * 2.5);
      const sx = Math.max(0, Math.min(el.naturalWidth - h, s.x * el.naturalWidth - h / 2));
      const sy = Math.max(0, Math.min(el.naturalHeight - h, s.y * el.naturalHeight - h / 2));
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(x, y, size, size, i ? 34 : 56);
      ctx.clip();
      ctx.drawImage(el, sx, sy, h, h, x, y, size, size);
      ctx.restore();
      // The colour sample has 16 places; few pieces fill them more than once.
      for (let j = i; j < 16; j += spots.length) tc.drawImage(el, sx, sy, h, h, (j % 4) * 12, Math.floor(j / 4) * 12, 12, 12);
    });
    // Its colours, over all the pieces that are shown.
    const px = tc.getImageData(0, 0, 48, 48).data;
    const swatches = readColours(px).swatches;
    swatches.forEach((s, i) => {
      ctx.fillStyle = hex(s.lab);
      ctx.beginPath();
      ctx.arc(W - M - 30 - (swatches.length - 1 - i) * 74, top + 42, 30, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(0,0,0,0.08)";
      ctx.lineWidth = 2;
      ctx.stroke();
    });
  }
  const blob = await new Promise<Blob>((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error("The sheet is too large for this browser"))), "image/png"));
  return new File([blob], "river-parts.png", { type: "image/png" });
}
