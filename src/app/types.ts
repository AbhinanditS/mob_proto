// The document: what is on each table, and every creative direction with all of
// its versions. Everything here is plain, immutable data, so undo is a list of
// earlier documents and saving is one write.

export type Facet = "material" | "form" | "type" | "composition" | "light" | "mood" | "lineage" | "medium";
export const FACETS: Facet[] = ["material", "form", "type", "composition", "light", "mood", "lineage", "medium"];

// The first four change the words and the picture. The last three are about the
// surface: how deep the form is, how large the material is, where light is from.
export type ParamKey = "cohesion" | "contrast" | "expression" | "interpretation" | "depth" | "scale" | "light";
export type Params = Record<ParamKey, number>; // each 0..1
export const NEUTRAL: Params = { cohesion: 0.7, contrast: 0.5, expression: 0.5, interpretation: 0.2, depth: 0.5, scale: 0.5, light: 0.3 };

export type VariantKey =
  | "minimal" | "expressive" | "organic" | "geometric" | "futuristic" | "playful"
  | "soft" | "raw" | "retro" | "dark" | "pattern" | "luxe";
export const VARIANTS: VariantKey[] = ["minimal", "expressive", "organic", "geometric", "futuristic", "playful", "soft", "raw", "retro", "dark", "pattern", "luxe"];
export type Treatment = Partial<Record<VariantKey, number>>; // how far a version leans each way, 0..1

// What a source gives to a direction. One image can give several things.
export type Role = "form" | "matter" | "colour" | "light";
export const ROLES: Role[] = ["form", "matter", "colour", "light"];
export type Roles = Partial<Record<Role, string>>; // role → ref of the source

// How form and matter become one surface.
export type MixKey = "press" | "wear" | "window" | "ink" | "glass" | "weave" | "mosaic" | "tint" | "split";
export const MIXES: MixKey[] = ["press", "wear", "window", "ink", "glass", "weave", "mosaic", "tint", "split"];
export type Mix = Partial<Record<MixKey, number>>; // continuous, so one can morph into another

// `ref` is an image id, or a version id when a direction feeds another one.
export interface Source {
  ref: string;
  weight: number;
}

// Text that replaces the computed reading. `words` comes from the writing model,
// `edits` from the person. Edits always win and survive every slider change.
export interface Words {
  name?: string;
  description?: string;
  facets?: Partial<Record<Facet, string>>;
  avoid?: string;
}

export interface Version {
  id: string;
  parents: string[]; // the versions it came from; two when aspects were combined
  sources: Source[];
  params: Params;
  treat: Treatment;
  mix: Mix;
  roles: Roles;
  seed: number;
  edits: Words;
  words?: Words;
  render?: string; // image id, when a picture was made from the prompt
  by: "combine" | "vary" | "tweak" | "blend" | "mix"; // the action that made it
  t: number;
  rejected?: boolean;
}

// Versions saved before roles and mixes existed looked like two images side by
// side; they keep that look.
export function upgrade(v: Version): Version {
  if (v.mix && v.roles && "depth" in v.params) return v;
  return { ...v, params: { ...NEUTRAL, ...v.params }, mix: v.mix ?? { split: 1 }, roles: v.roles ?? {} };
}

// The mix a version mainly uses.
export const mainMix = (mix: Mix): MixKey => MIXES.reduce((a, b) => ((mix[b] ?? 0) > (mix[a] ?? 0) ? b : a), "press");

export interface Direction {
  id: string;
  title?: string; // words of the person's own project, used on the pieces
  versions: Version[]; // oldest first; never removed
  current: string;
}

export interface Placed {
  id: string;
  kind: "image" | "direction";
  ref: string; // image id or direction id
  x: number; // center, in table units
  y: number;
  w: number;
  rot: number;
}

export interface Table {
  id: string;
  objects: Placed[]; // back to front
  links: [string, string][]; // relationships made by hand: two objects put side by side
  t: number;
}

export interface Doc {
  tables: Table[];
  table: string;
  directions: Record<string, Direction>;
  saved: string[]; // image ids and version ids, newest first
}

let seq = 0;
export function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}${(seq++).toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}

export const isVersion = (ref: string) => ref.startsWith("v-");
export const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
