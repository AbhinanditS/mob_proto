// Aesthetic synthesis on the device. No generative text model is needed: every
// word comes from scoring the lexicon against the source images, and every
// slider is an operation on those scores.
//
//   Blend           weights in the mean below.
//   Cohesion        which mean. An exponential mean slides from "loudest source
//                   wins" (differences stay) to "all sources must agree" (one
//                   shared language).
//   Contrast        rewards or removes the words that divide the sources.
//   Expression      moves along restrained → expressive in SigLIP2 text space.
//   Interpretation  replaces the sources' own words with those of images one
//                   step further out on the board, and leans toward abstraction.
//
// Each source also has something to give. The words for material come mostly
// from the source that gives the material, the words for form, type and layout
// from the one that gives the form, and so on.
//
// When a writing model is configured (src/app/api/llm), its text is laid over
// this reading. The person's own edits are laid over both.

import { dot, normalize } from "@/lib/vectors";
import { chroma, colourName, hex, labDistance, type Lab, type Swatch } from "./colour";
import { PULL, sameSense, TERMS } from "./lexicon";
import type { SpaceItem } from "./space";
import { clamp, FACETS, lerp, mainMix, ROLES, VARIANTS, type Facet, type Mix, type MixKey, type Params, type Role, type Treatment, type Version, type Words } from "./types";

export interface Material {
  ref: string;
  z: Float32Array; // word scores
  fused: Float32Array | null; // visual vector, null until an upload has been read
  swatches: Swatch[];
}

export interface Reading {
  name: string;
  description: string;
  traits: string[]; // the few strongest words
  facets: Record<Facet, string[]>;
  avoid: string[];
  tension: [string, string] | null;
  palette: Swatch[];
  z: Float32Array;
  target: Float32Array | null; // where the direction is in the visual space
  how?: How;
}

// Each way to mix, as a person would say it and as an instruction.
export const MIX_WORDS: Record<MixKey, { name: string; line: (form: string, matter: string) => string; do: string }> = {
  press: { name: "Press", line: (f, m) => `${f} pressed into ${m}`, do: "Press the form into the material as real relief, lit from one side." },
  wear: { name: "Wear", line: (f, m) => `${f} made of ${m}`, do: "Make the subject out of the material, standing alone on a plain ground." },
  window: { name: "Window", line: (f, m) => `${f} cut open onto ${m}`, do: "Cut the silhouette out of a flat sheet and show the second picture through it." },
  ink: { name: "Ink", line: (f, m) => `${f} printed on ${m}`, do: "Print the form in one ink on the material, so its grain breaks the ink." },
  glass: { name: "Glass", line: (f, m) => `${f} seen through ${m}`, do: "Show the form through the material as if it were glass, bent by its surface." },
  weave: { name: "Weave", line: (f, m) => `${f} woven with ${m}`, do: "Keep the large shapes of the form and give every surface the fine detail of the material." },
  mosaic: { name: "Mosaic", line: (f, m) => `${f} built from pieces of ${m}`, do: "Build the form from small pieces of the material." },
  tint: { name: "Tint", line: (f, m) => `${f} in the colours of ${m}`, do: "Keep the form as it is and recolour it with the palette, dark to light." },
  split: { name: "Split", line: (f, m) => `${f} beside ${m}`, do: "Put the two side by side with one clear border." },
};

export interface How {
  roles: Record<Role, string>;
  mix: Mix;
}

const FACET_ROLE: Partial<Record<Facet, Role>> = { material: "matter", form: "form", type: "form", composition: "form", medium: "form", light: "light" };
const ROLE_PULL = 0.78;

// Source weights for one facet, moved toward the source with that role.
function facetWeights(sources: Material[], w: number[], how: How | undefined, facet: Facet): number[] {
  const role = FACET_ROLE[facet];
  if (!how || !role) return w;
  return w.map((x, k) => lerp(x, sources[k].ref === how.roles[role] ? 1 : 0, ROLE_PULL));
}

const PER_FACET: Record<Facet, number> = { material: 2, form: 2, type: 1, composition: 1, light: 1, mood: 2, lineage: 1, medium: 1 };

export function normalizeWeights(weights: number[]): number[] {
  const total = weights.reduce((a, b) => a + Math.max(0, b), 0);
  return total > 0 ? weights.map((w) => Math.max(0, w) / total) : weights.map(() => 1 / weights.length);
}

// (1/β) · log Σ w · exp(β z): β > 0 leans to the maximum, β < 0 to the minimum,
// β → 0 is the weighted mean.
export function expMean(values: number[], weights: number[], beta: number): number {
  if (Math.abs(beta) < 0.02) return values.reduce((s, v, i) => s + v * weights[i], 0);
  const m = beta > 0 ? Math.max(...values) : Math.min(...values);
  let s = 0;
  for (let i = 0; i < values.length; i++) s += weights[i] * Math.exp(beta * (values[i] - m));
  return m + Math.log(Math.max(s, 1e-12)) / beta;
}

export function scoreWords(
  sources: Material[],
  weights: number[],
  params: Params,
  treat: Treatment,
  around: Float32Array | null,
  how?: How
): Float32Array {
  const even = normalizeWeights(weights);
  const tilted = Object.fromEntries(FACETS.map((f) => [f, facetWeights(sources, even, how, f)])) as Record<Facet, number[]>;
  const beta = lerp(1.6, -1.6, params.cohesion);
  const split = (params.contrast - 0.5) * 1.1;
  const push = (params.expression - 0.5) * 1.5;
  // A push may not carry a word further than this, or one word would win for
  // every pair of sources.
  const limit = (x: number) => clamp(x, -1.6, 1.4);
  const far = params.interpretation ** 1.4;
  const out = new Float32Array(TERMS.length);
  const values = new Array(sources.length);
  for (let t = 0; t < out.length; t++) {
    const w = tilted[TERMS[t].facet];
    let hi = -Infinity;
    let lo = Infinity;
    for (let k = 0; k < sources.length; k++) {
      const v = sources[k].z[t];
      values[k] = v;
      if (v > hi) hi = v;
      if (v < lo) lo = v;
    }
    let s = expMean(values, w, beta);
    if (sources.length > 1) s += split * Math.max(0, hi - lo - 1) * clamp(hi / 1.5);
    s += push * limit(PULL.expression[t]);
    if (around) s = lerp(s, around[t] * 1.6 - 0.35 * Math.max(0, hi), far * 0.8);
    s += far * 0.5 * limit(PULL.abstraction[t]);
    for (const v of VARIANTS) if (treat[v]) s += treat[v]! * 1.3 * limit(PULL[v][t]);
    out[t] = s;
  }
  return out;
}

// The visual target: the weighted mean of the source vectors on the unit
// sphere. It is only used to find related images, never as "the style".
export function targetVector(sources: Material[], weights: number[]): Float32Array | null {
  const w = normalizeWeights(weights);
  let out: Float32Array | null = null;
  sources.forEach((s, k) => {
    if (!s.fused) return;
    out ??= new Float32Array(s.fused.length);
    for (let i = 0; i < out.length; i++) out[i] += w[k] * s.fused[i];
  });
  if (out) normalize(out);
  return out;
}

// Mean word scores of the images just outside the sources' own neighbourhood.
export function ringWords(target: Float32Array | null, items: SpaceItem[], words: (i: number) => Float32Array, skip: Set<string>): Float32Array | null {
  if (!target) return null;
  const order = items
    .map((it, i) => ({ i, s: skip.has(it.id) ? -9 : 2 * dot(target, it.fused) - it.hub }))
    .sort((a, b) => b.s - a.s)
    .slice(6, 26);
  if (order.length === 0) return null;
  const out = new Float32Array(TERMS.length);
  for (const { i } of order) {
    const z = words(i);
    for (let t = 0; t < out.length; t++) out[t] += z[t] / order.length;
  }
  return out;
}

export function mixPalette(sources: Material[], weights: number[], params: Params, treat: Treatment = {}, colour?: string): Swatch[] {
  // The source that gives the colour leads, more so when things are unified.
  const w = normalizeWeights(weights).map((x, k) => (colour ? lerp(x, sources[k].ref === colour ? 1 : 0, 0.3 + 0.45 * params.cohesion) : x));
  const all: Swatch[] = sources.flatMap((s, k) => s.swatches.map((sw) => ({ lab: sw.lab, share: sw.share * w[k] })));
  if (all.length === 0) return [];
  const mean: Lab = [0, 0, 0];
  const total = all.reduce((s, x) => s + x.share, 0) || 1;
  for (const s of all) for (let d = 0; d < 3; d++) mean[d] += (s.lab[d] * s.share) / total;
  const pull = params.cohesion * 0.42;
  const light = lerp(0.7, 1.35, params.contrast);
  const T = (k: keyof Treatment) => treat[k] ?? 0;
  const sat = lerp(0.55, 1.4, params.expression) * (1 - 0.5 * T("minimal")) * (1 + 0.25 * T("playful")) * (1 - 0.3 * T("soft")) * (1 - 0.6 * T("raw"));
  const lift = 0.12 * T("soft") - 0.22 * T("dark") - 0.16 * T("luxe");
  const moved = all.map(({ lab, share }) => {
    const L = clamp(mean[0] + lift + (lerp(lab[0], mean[0], pull * 0.4) - mean[0]) * light, 0.04, 0.985);
    const a = lerp(lab[1], mean[1], pull) * sat;
    const b = lerp(lab[2], mean[2], pull) * sat;
    // A small vivid area matters more to the eye than its size.
    return { lab: [L, a, b] as Lab, share: share * (1 + 5 * Math.hypot(a, b)) };
  });
  moved.sort((a, b) => b.share - a.share);
  const out: Swatch[] = [];
  for (const s of moved) {
    const near = out.find((o) => labDistance(o.lab, s.lab) < 0.09);
    if (near) near.share += s.share;
    else if (out.length < 5) out.push({ ...s });
  }
  // The most colourful patch always has a place, however small it is.
  const vivid = moved.reduce((a, b) => (chroma(b.lab) * Math.min(1, b.share * 25) > chroma(a.lab) * Math.min(1, a.share * 25) ? b : a));
  if (chroma(vivid.lab) > 0.06 && !out.some((o) => labDistance(o.lab, vivid.lab) < 0.09)) out[Math.min(out.length, 4)] = { ...vivid };
  const sum = out.reduce((s, x) => s + x.share, 0);
  return out.map((s) => ({ ...s, share: s.share / sum })).sort((a, b) => b.share - a.share);
}

// Words for each facet. Where a facet lists two, the second keeps the strongest
// word the sources had before the sliders moved them (`own`), so a version of
// leather and glass is still about leather and glass.
function pickFacets(z: Float32Array, own: Float32Array): Record<Facet, number[]> {
  const out = {} as Record<Facet, number[]>;
  for (const f of FACETS) {
    const ranked = TERMS.map((_, i) => i).filter((i) => TERMS[i].facet === f).sort((a, b) => z[b] - z[a]);
    const chosen: number[] = [];
    for (const i of ranked) {
      if (chosen.length >= PER_FACET[f]) break;
      if (chosen.length > 0 && (z[i] < z[chosen[0]] - 1.4 || chosen.some((j) => sameSense(i, j)))) continue;
      chosen.push(i);
    }
    if (PER_FACET[f] > 1) {
      const root = ranked.reduce((a, b) => (own[b] > own[a] ? b : a));
      if (own[root] > 1 && z[root] > -0.5 && !chosen.includes(root)) chosen[PER_FACET[f] - 1] = root;
    }
    out[f] = chosen;
  }
  return out;
}

const stem = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 4);

// Two words: a quality, then a thing. At least one of them should be true of the
// sources themselves (`own`). The quality leans to the source that gives the
// material, the thing to the one that gives the form.
function makeName(z: Float32Array, own: Float32Array, sources: Material[], params: Params, how?: How): string {
  const giver = (r: Role) => sources.findIndex((x) => x.ref === how?.roles[r]);
  const matter = giver("matter");
  const form = giver("form");
  const lean = (t: number, k: number) => {
    let other = 0;
    for (let j = 0; j < sources.length; j++) if (j !== k) other += sources[j].z[t] / (sources.length - 1);
    return clamp((sources[k].z[t] - other) / 2, -1, 1);
  };
  const mods: number[] = [];
  const nouns: number[] = [];
  TERMS.forEach((t, i) => {
    if (t.mod && ["material", "mood", "light", "form", "lineage"].includes(t.facet)) mods.push(i);
    if (t.noun && ["lineage", "medium", "form", "material", "composition"].includes(t.facet)) nouns.push(i);
  });
  const top = (list: number[]) => list.sort((a, b) => z[b] + own[b] - z[a] - own[a]).slice(0, 18);
  const cross = sources.length > 1 ? params.contrast * 1.2 : 0;
  let best = "";
  let bs = -Infinity;
  for (const m of top(mods)) {
    for (const n of top(nouns)) {
      if (m === n || stem(TERMS[m].mod) === stem(TERMS[n].noun) || TERMS[m].facet === TERMS[n].facet) continue;
      const name = `${TERMS[m].mod} ${TERMS[n].noun}`;
      let s = z[m] + z[n] + (1.3 - 0.8 * params.interpretation) * Math.max(own[m], own[n]);
      if (cross) {
        let c = -1;
        if (matter >= 0 && form >= 0 && matter !== form) c = 1.3 * (lean(m, matter) + lean(n, form));
        else for (let a = 0; a < sources.length; a++) for (let b = 0; b < sources.length; b++) if (a !== b) c = Math.max(c, lean(m, a) + lean(n, b));
        s += cross * c;
      }
      if (s > bs) {
        bs = s;
        best = name;
      }
    }
  }
  return best || "Untitled";
}

// The clearest opposition between the two heaviest sources.
function findTension(sources: Material[], weights: number[]): [string, string] | null {
  if (sources.length < 2) return null;
  const [a, b] = weights.map((w, i) => ({ w, i })).sort((x, y) => y.w - x.w).map((x) => sources[x.i]);
  const side = (p: Material, q: Material) => {
    let best = -1;
    let bs = 1.2;
    TERMS.forEach((t, i) => {
      if (t.facet === "medium" || t.facet === "type") return;
      const s = p.z[i] - Math.max(0, q.z[i]) - Math.max(0, -p.z[i]);
      if (s > bs) {
        bs = s;
        best = i;
      }
    });
    return best;
  };
  const x = side(a, b);
  const y = side(b, a);
  return x >= 0 && y >= 0 ? [TERMS[x].label, TERMS[y].label] : null;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function synthesize(
  sources: Material[],
  weights: number[],
  params: Params,
  treat: Treatment,
  around: Float32Array | null,
  how?: How
): Reading {
  const z = scoreWords(sources, weights, params, treat, around, how);
  const own = scoreWords(sources, weights, { ...params, expression: 0.5, interpretation: 0 }, {}, null, how);
  const picked = pickFacets(z, own);
  const facets = {} as Record<Facet, string[]>;
  for (const f of FACETS) facets[f] = picked[f].map((i) => TERMS[i].label);
  const palette = mixPalette(sources, weights, params, treat, how?.roles.colour);

  const traits = FACETS.filter((f) => f !== "medium" && f !== "type")
    .map((f) => picked[f][0])
    .sort((a, b) => z[b] - z[a])
    .slice(0, 4)
    .map((i) => TERMS[i].label);

  // What to stay away from: words the sources and the sliders both reject, from
  // different facets so the list is useful.
  const avoid: string[] = [];
  const used = new Set<Facet>();
  for (const i of TERMS.map((_, i) => i).sort((a, b) => z[a] - z[b])) {
    if (avoid.length === 3) break;
    if (used.has(TERMS[i].facet) || TERMS[i].facet === "medium" || TERMS[i].facet === "type") continue;
    used.add(TERMS[i].facet);
    avoid.push(TERMS[i].label);
  }

  const colours = palette.slice().sort((a, b) => b.share * (1 + 8 * chroma(b.lab)) - a.share * (1 + 8 * chroma(a.lab)));
  const names = [...new Set(colours.map((c) => colourName(c.lab)))].slice(0, 2);
  // One sentence that says what was done with the two main sources.
  const one = (ref: string, facet: Facet) => {
    const src = sources.find((x) => x.ref === ref);
    if (!src) return facets[facet][0];
    return TERMS[TERMS.map((_, i) => i).filter((i) => TERMS[i].facet === facet).reduce((a, b) => (src.z[b] > src.z[a] ? b : a))].label;
  };
  const said = how && sources.length > 1 ? MIX_WORDS[mainMix(how.mix)].line(one(how.roles.form, "form"), one(how.roles.matter, "material")) : `${facets.material[0]} and ${facets.form[0]}`;
  const description = `${cap(said)}, in ${names.join(" and ")}.`;

  return {
    name: makeName(z, own, sources, params, how),
    description,
    traits,
    facets,
    avoid,
    tension: findTension(sources, weights),
    palette,
    z,
    target: targetVector(sources, weights),
    how,
  };
}

// ---- text of a direction --------------------------------------------------------

export interface Sheet {
  name: string;
  description: string;
  facets: Record<Facet, string>;
  avoid: string;
}

export function sheetOf(reading: Reading, version: Pick<Version, "edits" | "words">): Sheet {
  const layer = <K extends keyof Words>(k: K) => version.edits[k] ?? version.words?.[k];
  const facets = {} as Record<Facet, string>;
  for (const f of FACETS) facets[f] = version.edits.facets?.[f] ?? version.words?.facets?.[f] ?? reading.facets[f].join(", ");
  return {
    name: (layer("name") as string) ?? reading.name,
    description: (layer("description") as string) ?? reading.description,
    facets,
    avoid: (layer("avoid") as string) ?? reading.avoid.join(", "),
  };
}

const scale = (x: number, words: string[]) => words[Math.min(words.length - 1, Math.floor(clamp(x) * words.length))];

export function treatmentWords(params: Params, treat: Treatment, several: boolean): string {
  const out = [
    scale(params.expression, ["very restrained", "restrained", "balanced", "expressive", "exaggerated"]),
    scale(params.interpretation, ["faithful to the references", "close to the references", "loosely interpreted", "abstracted", "far from the references"]),
  ];
  if (several) {
    out.push(scale(params.cohesion, ["references kept apart", "references side by side", "partly merged", "merged", "one unified language"]));
    out.push(scale(params.contrast, ["low contrast between them", "gentle contrast", "clear contrast", "strong contrast", "hard opposition"]));
  }
  if (several) out.push(scale(params.depth, ["flat", "shallow relief", "clear relief", "deep relief", "sculpted relief"]));
  if (several) out.push(scale(params.scale, ["very fine material grain", "fine material grain", "natural material scale", "enlarged material", "macro material"]));
  out.push(`light from the ${scale(params.light, ["left", "upper left", "top", "upper right", "right"])}`);
  for (const v of VARIANTS) if ((treat[v] ?? 0) > 0.2) out.push(`${treat[v]! > 0.65 ? "clearly" : "slightly"} ${v}`);
  return out.join(", ");
}

const TITLES: Record<Facet, string> = {
  material: "Material", form: "Form", type: "Type", composition: "Composition", light: "Light", mood: "Mood", lineage: "Lineage", medium: "Medium",
};
export const facetTitle = (f: Facet) => TITLES[f];

export function promptOf(reading: Reading, version: Version): string {
  const s = sheetOf(reading, version);
  const lines = [`${s.name}`, s.description, ""];
  if (reading.how && version.sources.length > 1) {
    // References by number, in the order they are sent or attached.
    const at = (ref: string) => version.sources.findIndex((x) => x.ref === ref) + 1;
    const gives = new Map<number, Role[]>();
    for (const r of ROLES) gives.set(at(reading.how.roles[r]), [...(gives.get(at(reading.how.roles[r])) ?? []), r]);
    const plain: Record<Role, string> = { form: "form", matter: "material", colour: "colour", light: "light" };
    lines.push(`References: ${[...gives].sort((a, b) => a[0] - b[0]).map(([n, r]) => `${r.map((x) => plain[x]).join(" and ")} from ${n}`).join(", ")}`);
    lines.push(`Combine: ${MIX_WORDS[mainMix(reading.how.mix)].do}`);
  }
  for (const f of FACETS) if (s.facets[f].trim()) lines.push(`${TITLES[f]}: ${s.facets[f]}`);
  lines.push(`Palette: ${reading.palette.map((p) => `${hex(p.lab)} ${colourName(p.lab)}`).join(", ")}`);
  if (reading.tension && version.params.contrast > 0.35) lines.push(`Tension: ${reading.tension[0]} against ${reading.tension[1]}`);
  lines.push(`Treatment: ${treatmentWords(version.params, version.treat, version.sources.length > 1)}`);
  if (s.avoid.trim()) lines.push(`Avoid: ${s.avoid}`);
  return lines.join("\n");
}

// ---- relationships --------------------------------------------------------------

export interface Relation {
  similarity: number; // 0..1: share of all image pairs on the board that are less alike
  shared: string[];
  a: string[];
  b: string[];
}

export function relate(A: Material, B: Material, pairs: Float32Array): Relation {
  let similarity = 0.5;
  if (A.fused && B.fused) {
    const s = dot(A.fused, B.fused);
    let lo = 0;
    let hi = pairs.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pairs[mid] < s) lo = mid + 1;
      else hi = mid;
    }
    similarity = lo / Math.max(1, pairs.length);
  }
  const best = (score: (i: number) => number, n: number, min: number) => {
    const out: number[] = [];
    for (const i of TERMS.map((_, i) => i).sort((p, q) => score(q) - score(p))) {
      if (out.length === n || score(i) < min) break;
      if (!out.some((j) => sameSense(i, j) || TERMS[i].facet === TERMS[j].facet)) out.push(i);
    }
    return out.map((i) => TERMS[i].label);
  };
  return {
    similarity,
    shared: best((i) => Math.min(A.z[i], B.z[i]), 2, 0.45),
    a: best((i) => A.z[i] - Math.max(0, B.z[i]), 2, 0.8),
    b: best((i) => B.z[i] - Math.max(0, A.z[i]), 2, 0.8),
  };
}

// Images from the board that lie between two others, ordered from A to B.
export function between(A: Float32Array, B: Float32Array, items: SpaceItem[], skip: Set<string>, n: number): { id: string; at: number }[] {
  const scored = items
    .filter((it) => !skip.has(it.id))
    .map((it) => {
      const a = dot(A, it.fused);
      const b = dot(B, it.fused);
      return { id: it.id, near: a + b + 0.5 * Math.min(a, b) - it.hub, lean: b - a };
    })
    .sort((x, y) => y.near - x.near)
    .slice(0, Math.max(n * 5, 30));
  const max = Math.max(...scored.map((s) => Math.abs(s.lean)), 1e-6);
  const out: { id: string; at: number }[] = [];
  const taken = new Set<string>();
  for (let k = 0; k < n; k++) {
    const at = (k + 1) / (n + 1);
    let best: (typeof scored)[number] | null = null;
    let bs = -Infinity;
    for (const s of scored) {
      if (taken.has(s.id)) continue;
      const score = s.near - 1.6 * Math.abs((s.lean / max) * 0.5 + 0.5 - at);
      if (score > bs) {
        bs = score;
        best = s;
      }
    }
    if (!best) break;
    taken.add(best.id);
    out.push({ id: best.id, at });
  }
  return out;
}

// Images that support a finished reading: near its target, and carrying the
// words the sliders brought in.
export function references(reading: Reading, items: SpaceItem[], words: (i: number) => Float32Array, skip: Set<string>, n: number): string[] {
  const top = TERMS.map((_, i) => i).sort((a, b) => reading.z[b] - reading.z[a]).slice(0, 14);
  return items
    .map((it, i) => {
      if (skip.has(it.id)) return { id: it.id, s: -Infinity };
      const z = words(i);
      const w = top.reduce((s, t) => s + z[t], 0) / top.length;
      return { id: it.id, s: (reading.target ? 2 * dot(reading.target, it.fused) - it.hub : 0) + 0.16 * w };
    })
    .sort((a, b) => b.s - a.s)
    .slice(0, n)
    .map((x) => x.id);
}
