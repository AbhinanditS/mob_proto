// Build-time: parts that keep coming back on the board.
//   src/data/motifs.json  [{ i, x, y, r, in: [image, …] }], most telling first
// A motif is a small region that is found in several images, but not all over
// each of them, and that is not a plain ground. Run with `npm run details`.

import fs from "fs";
import path from "path";
import sharp from "sharp";
import { DETAIL_DIM, DETAIL_GRID, PARTS } from "../src/lib/details";
import { bestIn, compare, vectorAt, type Board } from "../src/app/play/parts";

const ROOT = process.cwd();
const COUNT = 28;
const R = 0.15;

export async function motifs() {
  const { items } = JSON.parse(fs.readFileSync(path.join(ROOT, "src", "data", "space.json"), "utf8")) as { items: { id: string; thumb: string; w: number; h: number; cluster: number }[] };
  const raw = fs.readFileSync(path.join(ROOT, "public", "details.bin"));
  const n = items.length;
  const G = DETAIL_GRID;
  const bytes = items.map((_, i) => new Int8Array(raw.buffer, raw.byteOffset + i * PARTS * DETAIL_DIM, PARTS * DETAIL_DIM));
  const board: Board = { ids: items.map((it) => it.id), aspect: items.map((it) => it.w / it.h), bytes };

  // How much there is to see at every grid point.
  const busy = await Promise.all(items.map(async (it) => {
    const px = await sharp(path.join(ROOT, "public", it.thumb)).flatten({ background: "#ffffff" }).greyscale().resize(G * 5, G * 5, { fit: "fill" }).raw().toBuffer();
    return Float32Array.from({ length: PARTS }, (_, p) => {
      let s = 0;
      let s2 = 0;
      for (let y = 0; y < 5; y++) {
        for (let x = 0; x < 5; x++) {
          const v = px[(Math.floor(p / G) * 5 + y) * G * 5 + (p % G) * 5 + x] / 255;
          s += v / 25;
          s2 += (v * v) / 25;
        }
      }
      return Math.sqrt(Math.max(0, s2 - s * s));
    });
  }));

  // Candidates: inside the subject, where there is something to see, a few for
  // each image.
  const atlas = await sharp(path.join(ROOT, "public", "subjects.webp")).greyscale().raw().toBuffer({ resolveWithObject: true });
  const inside = (i: number, x: number, y: number) => atlas.data[(Math.floor(i / 16) * 128 + Math.floor(y * 128)) * atlas.info.width + (i % 16) * 128 + Math.floor(x * 128)] / 255;
  const found: { i: number; x: number; y: number; v: Float32Array; s: number; in: number[] }[] = [];
  for (let i = 0; i < n; i++) {
    const at: { x: number; y: number; b: number }[] = [];
    for (let y = 2; y < G - 2; y++) {
      for (let x = 2; x < G - 2; x++) {
        const u = (x + 0.5) / G;
        const v = (y + 0.5) / G;
        const b = busy[i][y * G + x];
        if (b > 0.04 && inside(i, u, v) > 0.5) at.push({ x: u, y: v, b: Math.min(b, 0.2) + 0.1 * inside(i, u, v) });
      }
    }
    at.sort((p, q) => q.b - p.b);
    const few: typeof at = [];
    for (const p of at) if (few.length < 5 && !few.some((q) => Math.hypot((p.x - q.x) * board.aspect[i], p.y - q.y) < R * 1.3)) few.push(p);
    for (const p of few) {
      const fit = compare({ ref: items[i].id, x: p.x, y: p.y, r: R }, board)!;
      const all = items.map((_, j) => ({ j, s: j === i ? -9 : bestIn(fit, j, R).score })).sort((q, r) => r.s - q.s);
      if (all[3].s < 0.66) continue;
      const best = all.slice(0, 5).reduce((q, m) => q + m.s, 0) / 5;
      const usual = all[Math.floor(n / 2)].s;
      const list = all.filter((m) => m.s > Math.max(0.64, best - 0.13)).slice(0, 23);
      // Telling: far better than the usual image, and in several.
      found.push({ i, x: p.x, y: p.y, v: vectorAt(bytes[i], p.x, p.y), s: (best - usual) * (1 + 0.07 * Math.min(list.length, 9)), in: [i, ...list.map((m) => m.j)] });
    }
  }
  found.sort((p, q) => q.s - p.s);
  console.log(`${found.length} parts that come back`);

  const out: { i: number; x: number; y: number; r: number; in: number[] }[] = [];
  const taken: typeof found = [];
  const kinds = new Map<number, number>();
  for (const f of found) {
    if (out.length === COUNT) break;
    const kind = items[f.i].cluster;
    if (taken.some((t) => t.i === f.i || t.v.reduce((q, v, k) => q + v * f.v[k], 0) > 0.5 || f.in.slice(0, 6).filter((j) => t.in.slice(0, 6).includes(j)).length > 2) || (kinds.get(kind) ?? 0) > 2) continue;
    taken.push(f);
    kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
    out.push({ i: f.i, x: +f.x.toFixed(3), y: +f.y.toFixed(3), r: R, in: f.in });
  }
  fs.writeFileSync(path.join(ROOT, "src", "data", "motifs.json"), JSON.stringify(out));
  console.log(`Wrote ${out.length} motifs`);
}

if (process.argv[1]?.endsWith("motifs.ts")) motifs().catch((err) => {
  console.error(err);
  process.exit(1);
});
