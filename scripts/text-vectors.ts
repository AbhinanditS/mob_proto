// SigLIP2 text vectors for the offline scripts, with a disk cache keyed by
// model and prompt, so re-runs only embed what changed.

import fs from "fs";
import path from "path";
import { AutoTokenizer, SiglipTextModel } from "@huggingface/transformers";
import { SIGLIP_MODEL, TEXT_MAX_LENGTH, TEXT_TEMPLATES, prepareText } from "../src/model";
import { decodeHalf, encodeHalf, normalize } from "../src/lib/vectors";

const CACHE_DIR = path.join(process.cwd(), ".cache", "precompute");

export function loadCache(name: string): Record<string, string> {
  const file = path.join(CACHE_DIR, `${name}.json`);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
}

export function saveCache(name: string, data: Record<string, string>) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  fs.writeFileSync(path.join(CACHE_DIR, `${name}.json`), JSON.stringify(data));
}

// One vector per term: the normalized mean over the prompt templates.
export async function embedTerms(terms: string[]): Promise<Float32Array[]> {
  const cache = loadCache("text");
  const prompts = terms.flatMap((t) => TEXT_TEMPLATES.map((tpl) => prepareText(tpl.replace("{}", t))));
  const missing = [...new Set(prompts.filter((p) => !cache[`${SIGLIP_MODEL}|${p}`]))];
  if (missing.length > 0) {
    console.log(`Embedding ${missing.length} text prompts…`);
    const tokenizer = await AutoTokenizer.from_pretrained(SIGLIP_MODEL);
    const model = await SiglipTextModel.from_pretrained(SIGLIP_MODEL, { dtype: "q8" });
    for (const p of missing) {
      const inputs = tokenizer(p, { padding: "max_length", truncation: true, max_length: TEXT_MAX_LENGTH });
      const v = Float32Array.from((await model(inputs)).pooler_output.data as Float32Array);
      cache[`${SIGLIP_MODEL}|${p}`] = encodeHalf(v);
    }
    saveCache("text", cache);
  }
  return terms.map((t) => {
    const acc = new Float32Array(decodeHalf(cache[`${SIGLIP_MODEL}|${prepareText(TEXT_TEMPLATES[0].replace("{}", t))}`]).length);
    for (const tpl of TEXT_TEMPLATES) {
      const v = decodeHalf(cache[`${SIGLIP_MODEL}|${prepareText(tpl.replace("{}", t))}`]);
      normalize(v);
      for (let i = 0; i < acc.length; i++) acc[i] += v[i];
    }
    normalize(acc);
    return acc;
  });
}
