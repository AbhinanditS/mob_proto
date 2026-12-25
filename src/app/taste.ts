// Taste, read from what someone does. Every action leaves a small signal on the
// images it touched. Nothing here is a profile or one average vector: affinity
// is measured against each image separately, so several unrelated likes can
// stand next to each other, and a contradiction stays a contradiction.

import { dot } from "@/lib/vectors";
import { AXES, TERMS } from "./lexicon";
import { NEUTRAL, type MixKey, type ParamKey, type Params } from "./types";

export type SignalKind =
  | "pull" // brought onto a table
  | "discard" // thrown away
  | "look" // opened large
  | "duplicate"
  | "link" // put side by side
  | "combine"
  | "save"
  | "unsave"
  | "keep" // a version chosen over the others
  | "reject" // a version thrown away
  | "refine" // a slider let go
  | "revisit" // an older version or table opened again
  | "nearer" // moved toward the middle of the taste field by hand
  | "further";

export interface Signal {
  t: number;
  k: SignalKind;
  ids: string[]; // image ids; for a direction, the images behind it
  params?: Params; // for refine and save
  mix?: MixKey; // the way of mixing that was kept or saved
  word?: string; // for nearer and further on a word
}

const STRENGTH: Record<SignalKind, number> = {
  pull: 0.6, discard: -0.9, look: 0.25, duplicate: 0.5, link: 0.3, combine: 0.9, save: 1.6, unsave: -1.2,
  keep: 0.9, reject: -0.45, refine: 0.2, revisit: 0.4, nearer: 2, further: -2.4,
};
const HALF_LIFE = 45 * 24 * 3600 * 1000; // a signal counts half after 45 days
export const LOG_LIMIT = 4000;

export interface TasteWord {
  i: number; // index in the lexicon
  score: number; // -1..1
  images: number; // how many different images support it
}

export interface Contradiction {
  a: string;
  b: string;
  balance: number; // 0..1, share of the evidence on the b side
}

export interface Taste {
  weights: Map<string, number>;
  affinity: Float32Array; // -1..1 per library image
  words: TasteWord[]; // strongest first, both signs
  contradictions: Contradiction[];
  pairs: { a: string; b: string; n: number }[]; // images combined more than once
  proposal: [string, string] | null; // two liked things that never met
  defaults: Params; // where new directions start
  mixes: Partial<Record<MixKey, number>>; // ways to mix, by how often they are kept
  evidence: number; // images with a clear signal
}

export interface TasteImage {
  id: string;
  fused: Float32Array;
  z: Float32Array;
  axes: number[];
}

const squash = (x: number) => x / (1 + Math.abs(x));

export function readTaste(log: Signal[], images: TasteImage[], now = Date.now()): Taste {
  const weights = new Map<string, number>();
  const wordPush = new Map<string, number>();
  const pairCount = new Map<string, number>();
  const sliders = Object.fromEntries(Object.keys(NEUTRAL).map((k) => [k, { s: 0, w: 0 }])) as Record<ParamKey, { s: number; w: number }>;
  const mixes: Partial<Record<MixKey, number>> = {};
  for (const e of log) {
    const age = 0.5 ** (Math.max(0, now - e.t) / HALF_LIFE);
    const s = STRENGTH[e.k] * age;
    if (e.word) {
      wordPush.set(e.word, (wordPush.get(e.word) ?? 0) + s);
      continue;
    }
    // One action over many images says less about each of them.
    const each = s / Math.sqrt(Math.max(1, e.ids.length));
    for (const id of e.ids) weights.set(id, (weights.get(id) ?? 0) + each);
    if (e.k === "combine" || e.k === "link") {
      for (let a = 0; a < e.ids.length; a++) {
        for (let b = a + 1; b < e.ids.length; b++) {
          const key = [e.ids[a], e.ids[b]].sort().join("|");
          pairCount.set(key, (pairCount.get(key) ?? 0) + (e.k === "combine" ? 1 : 0.5));
        }
      }
    }
    if (e.mix && s !== 0) mixes[e.mix] = (mixes[e.mix] ?? 0) + s;
    if (e.params && (e.k === "refine" || e.k === "save" || e.k === "keep")) {
      for (const k of Object.keys(sliders) as ParamKey[]) {
        sliders[k].s += (e.params[k] ?? NEUTRAL[k]) * age;
        sliders[k].w += age;
      }
    }
  }
  for (const [id, w] of weights) weights.set(id, squash(w * 0.9) * 1.6);

  const known = images.filter((im) => Math.abs(weights.get(im.id) ?? 0) > 0.05);

  // Affinity: similarity to each image with a signal, one at a time, plus the
  // image's own signal.
  const affinity = new Float32Array(images.length);
  images.forEach((im, i) => {
    let pos = 0;
    let neg = 0;
    for (const k of known) {
      if (k.id === im.id) continue;
      const near = Math.max(0, dot(im.fused, k.fused) - 0.12);
      const w = weights.get(k.id)! * near * near * 9;
      if (w > 0) pos += w;
      else neg += w;
    }
    affinity[i] = Math.max(-1, Math.min(1, squash((weights.get(im.id) ?? 0) * 1.6 + pos + neg) * 1.35));
  });

  // Words: a word counts only when several different images carry it.
  const words: TasteWord[] = [];
  TERMS.forEach((term, t) => {
    let s = 0;
    let norm = 0;
    let n = 0;
    for (const k of known) {
      const w = weights.get(k.id)!;
      const z = Math.max(-0.5, Math.min(2.5, k.z[t]));
      s += w * z;
      norm += Math.abs(w);
      if (z > 0.9) n++;
    }
    const push = wordPush.get(term.label) ?? 0;
    const evidence = norm > 0 ? (s / norm) * Math.min(1, known.length / 6) : 0;
    const score = Math.max(-1, Math.min(1, evidence * 0.8 + push * 0.4));
    if (Math.abs(push) > 0.1 || (known.length >= 4 && n >= 3 && Math.abs(score) > 0.22)) words.push({ i: t, score, images: n });
  });
  words.sort((a, b) => Math.abs(b.score) - Math.abs(a.score));

  // Contradictions: both ends of an axis hold real weight among the liked images.
  const liked = known.filter((k) => weights.get(k.id)! > 0.2);
  const contradictions: Contradiction[] = [];
  if (liked.length >= 6) {
    AXES.forEach((axis, x) => {
      let a = 0;
      let b = 0;
      let na = 0;
      let nb = 0;
      for (const k of liked) {
        const v = k.axes[x];
        const w = weights.get(k.id)! * Math.max(0, Math.abs(v) - 0.5);
        if (v < -0.5) {
          a += w;
          na++;
        } else if (v > 0.5) {
          b += w;
          nb++;
        }
      }
      const balance = b / Math.max(1e-6, a + b);
      if (na >= 2 && nb >= 2 && balance > 0.3 && balance < 0.7) contradictions.push({ a: axis.a, b: axis.b, balance });
    });
    contradictions.sort((p, q) => Math.abs(p.balance - 0.5) - Math.abs(q.balance - 0.5));
  }

  // A next step: two liked images that are far apart and were never combined.
  let proposal: [string, string] | null = null;
  let best = 0;
  for (let a = 0; a < liked.length; a++) {
    for (let b = a + 1; b < liked.length; b++) {
      if (pairCount.has([liked[a].id, liked[b].id].sort().join("|"))) continue;
      const s = weights.get(liked[a].id)! * weights.get(liked[b].id)! * (0.6 - dot(liked[a].fused, liked[b].fused));
      if (s > best) {
        best = s;
        proposal = [liked[a].id, liked[b].id];
      }
    }
  }

  // New directions start part of the way toward where the sliders usually end.
  const defaults = { ...NEUTRAL };
  for (const k of Object.keys(sliders) as ParamKey[]) {
    const { s, w } = sliders[k];
    if (w >= 3) defaults[k] = NEUTRAL[k] + (s / w - NEUTRAL[k]) * Math.min(0.7, w / 20);
  }

  const pairs = [...pairCount.entries()]
    .filter(([, n]) => n >= 1.5)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([key, n]) => ({ a: key.split("|")[0], b: key.split("|")[1], n }));

  return { weights, affinity, words, contradictions: contradictions.slice(0, 2), pairs, proposal, defaults, mixes, evidence: known.length };
}
