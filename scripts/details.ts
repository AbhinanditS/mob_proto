// Build-time: what every part of every image looks like.
//   public/details.bin        one byte vector per part, images in board order
//   public/details-basis.bin  to describe the parts of images that are added
//   src/data/qualities.json   plain qualities: empty or full, dark or light, …
// Run with `npm run details` after the board changes.

import fs from "fs";
import path from "path";
import sharp from "sharp";
import { AutoModel, Tensor, env } from "@huggingface/transformers";
import { DINO_MODEL } from "../src/model";
import { measure } from "../src/app/measure";
import { DETAIL_DIM, gridTokens, pack, PARTS, project } from "../src/lib/details";
import { SUBJECT_INPUT, subjectInput } from "../src/lib/subject";

const ROOT = process.cwd();
env.cacheDir = process.env.HF_CACHE ?? env.cacheDir;

async function main() {
  const { items } = JSON.parse(fs.readFileSync(path.join(ROOT, "src", "data", "space.json"), "utf8")) as { items: { thumb: string; w: number; h: number }[] };
  const qualities = await Promise.all(items.map(async (it) => {
    const px = await sharp(path.join(ROOT, "public", it.thumb)).flatten({ background: "#ffffff" }).resize(128, 128, { fit: "fill" }).ensureAlpha().raw().toBuffer();
    return measure(px, it.w / it.h).map((x) => Math.round(x * 1e4) / 1e4);
  }));
  fs.writeFileSync(path.join(ROOT, "src", "data", "qualities.json"), JSON.stringify(qualities));
  if (process.argv.includes("--qualities")) return;
  const model = await AutoModel.from_pretrained(DINO_MODEL, { dtype: "q4" });
  const N = SUBJECT_INPUT;
  const grids: Float32Array[] = [];
  let D = 0;
  for (const [k, it] of items.entries()) {
    const px = await sharp(path.join(ROOT, "public", it.thumb)).flatten({ background: "#ffffff" }).removeAlpha().resize(N, N, { fit: "fill" }).raw().toBuffer();
    const h = (await model({ pixel_values: new Tensor("float32", subjectInput(px, 3), [1, 3, N, N]) })).last_hidden_state;
    D = h.dims[2];
    grids.push(gridTokens(h.data as Float32Array, D));
    if ((k + 1) % 25 === 0 || k === items.length - 1) console.log(`  ${k + 1}/${items.length}`);
  }

  // Main axes of a sample of all parts, by orthogonal iteration.
  const mean = new Float32Array(D);
  for (const g of grids) for (let i = 0; i < PARTS; i++) for (let d = 0; d < D; d++) mean[d] += g[i * D + d] / (grids.length * PARTS);
  const cov = new Float64Array(D * D);
  const row = new Float64Array(D);
  for (const [k, g] of grids.entries()) {
    for (let i = k % 7; i < PARTS; i += 7) {
      for (let d = 0; d < D; d++) row[d] = g[i * D + d] - mean[d];
      for (let a = 0; a < D; a++) for (let b = a; b < D; b++) cov[a * D + b] += row[a] * row[b];
    }
  }
  for (let a = 0; a < D; a++) for (let b = 0; b < a; b++) cov[a * D + b] = cov[b * D + a];
  let axes = Array.from({ length: DETAIL_DIM }, (_, k) => Float64Array.from({ length: D }, (_, d) => Math.sin(1 + k * 17.3 + d * (0.37 + k * 0.11))));
  for (let step = 0; step < 60; step++) {
    axes = axes.map((v) => {
      const out = new Float64Array(D);
      for (let a = 0; a < D; a++) {
        let s = 0;
        for (let b = 0; b < D; b++) s += cov[a * D + b] * v[b];
        out[a] = s;
      }
      return out;
    });
    for (let k = 0; k < DETAIL_DIM; k++) {
      for (let j = 0; j < k; j++) {
        let s = 0;
        for (let d = 0; d < D; d++) s += axes[k][d] * axes[j][d];
        for (let d = 0; d < D; d++) axes[k][d] -= s * axes[j][d];
      }
      const n = Math.hypot(...axes[k]) || 1;
      for (let d = 0; d < D; d++) axes[k][d] /= n;
    }
  }
  const flat = Float32Array.from(axes.flatMap((v) => [...v]));
  const parts = grids.map((g) => project(g, D, { mean, axes: flat }));
  const place = new Float32Array(PARTS * DETAIL_DIM);
  for (const p of parts) for (let i = 0; i < place.length; i++) place[i] += p[i] / parts.length;

  fs.writeFileSync(path.join(ROOT, "public", "details-basis.bin"), Buffer.concat([mean, flat, place].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))));
  const out = Buffer.concat(parts.map((p) => Buffer.from(pack(p, place).buffer)));
  fs.writeFileSync(path.join(ROOT, "public", "details.bin"), out);
  console.log(`Wrote details.bin (${(out.length / 1e6).toFixed(1)} MB) for ${items.length} images`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
