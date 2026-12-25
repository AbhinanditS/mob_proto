// The document: what is on each table, and every creative direction with all of
// its versions. Everything here is plain, immutable data, so undo is a list of
// earlier documents and saving is one write.

export type Facet = "material" | "form" | "type" | "composition" | "light" | "mood" | "lineage" | "medium";
export const FACETS: Facet[] = ["material", "form", "type", "composition", "light", "mood", "lineage", "medium"];

export type ParamKey = "cohesion" | "contrast" | "expression" | "interpretation";
export type Params = Record<ParamKey, number>; // each 0..1
export const NEUTRAL: Params = { cohesion: 0.55, contrast: 0.5, expression: 0.5, interpretation: 0.3 };

export type VariantKey = "minimal" | "expressive" | "organic" | "geometric" | "futuristic" | "playful";
export const VARIANTS: VariantKey[] = ["minimal", "expressive", "organic", "geometric", "futuristic", "playful"];
export type Treatment = Partial<Record<VariantKey, number>>; // how far a version leans each way, 0..1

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
  seed: number;
  edits: Words;
  words?: Words;
  render?: string; // image id, when a picture was made from the prompt
  by: "combine" | "vary" | "tweak" | "blend"; // the action that made it
  t: number;
  rejected?: boolean;
}

export interface Direction {
  id: string;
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
