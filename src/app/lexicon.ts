// The style lexicon at runtime: decodes src/data/lexicon.json (built offline by
// scripts/lexicon.ts with the SigLIP2 text tower) and reads images against it.

import raw from "@/data/lexicon.json";
import { decodeHalf, dot } from "@/lib/vectors";
import type { Facet } from "./types";

export interface Term {
  label: string;
  mod: string; // form used as the first word of a name
  noun: string; // form used as the last word of a name
  facet: Facet;
}

const DATA = raw as unknown as {
  terms: (Term & { m: number; sd: number; v: string })[];
  pull: Record<string, number[]>;
  axes: { a: string; b: string; m: number; sd: number; v: string }[];
};

export const TERMS: Term[] = DATA.terms;
export const TERM_VECTORS = DATA.terms.map((t) => decodeHalf(t.v));
export const PULL = DATA.pull; // effect of each direction on each word, z-scored
export const AXES = DATA.axes.map((x) => ({ a: x.a, b: x.b, m: x.m, sd: x.sd, v: decodeHalf(x.v) }));

const HUB = 0.7;

// How strongly each word fits an image, in standard deviations over the board.
// Images full of text score high on every word, so part of the image's own
// average is removed.
export function readWords(siglip: Float32Array): Float32Array {
  const z = new Float32Array(TERMS.length);
  let mean = 0;
  for (let i = 0; i < z.length; i++) {
    z[i] = (dot(siglip, TERM_VECTORS[i]) - DATA.terms[i].m) / DATA.terms[i].sd;
    mean += z[i] / z.length;
  }
  for (let i = 0; i < z.length; i++) z[i] -= HUB * mean;
  return z;
}

// Position on each pair of opposites, negative toward the first name.
export function readAxes(siglip: Float32Array): number[] {
  return AXES.map((x) => (dot(siglip, x.v) - x.m) / x.sd);
}

const BY_LABEL = new Map(TERMS.map((t, i) => [t.label.toLowerCase(), i]));

// A lexicon word typed as a search needs no model download.
export function wordVector(text: string): Float32Array | null {
  const q = text.trim().toLowerCase();
  const exact = BY_LABEL.get(q);
  if (exact !== undefined) return TERM_VECTORS[exact];
  const i = TERMS.findIndex((t) => t.mod.toLowerCase() === q || t.noun.toLowerCase() === q);
  return i >= 0 ? TERM_VECTORS[i] : null;
}

// Two words that say nearly the same thing should not both be listed.
export const sameSense = (i: number, j: number) => dot(TERM_VECTORS[i], TERM_VECTORS[j]) > 0.93;
