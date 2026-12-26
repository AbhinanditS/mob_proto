// Every image the app knows: the board from space.json plus uploads and
// renders. Holds what the models and the pixels say about each one, and turns
// any reference (image or version) into material for synthesis.

import { dot } from "@/lib/vectors";
import { readColours, type ColourRead } from "./colour";
import qualities from "@/data/qualities.json";
import { readAxes, readWords, TERMS } from "./lexicon";
import { measure } from "./measure";
import { PLAIN_LOOK, readLook, type Look } from "./look";
import { fusedVector, loadSpace, placeUpload, type SpaceCluster, type SpaceItem } from "./space";
import { ringWords, synthesize, targetVector, type Material, type Reading } from "./synth";
import { suggest, type Suggestion } from "./suggest";
import { isVersion, ROLES, type Doc, type Role, type Version } from "./types";

export const ATLAS = { url: "/atlas.webp", subjects: "/subjects.webp", cell: 128, cols: 16 };

const space = loadSpace();

export class Library {
  items: SpaceItem[] = space.items;
  clusters: SpaceCluster[] = space.clusters;
  readonly boardSize = space.items.length;
  private index = new Map(space.items.map((it, i) => [it.id, i]));
  private words = new Map<string, Float32Array>();
  private axes = new Map<string, number[]>();
  private colours = new Map<string, ColourRead>();
  private looks = new Map<string, Look>();
  // Plain qualities from the pixels, see measure.ts.
  measures = new Map<string, number[]>(space.items.map((it, i) => [it.id, (qualities as number[][])[i]]));
  private readings = new Map<string, Reading>();
  colourRev = 0; // changes when any image gets its colours
  private pairSample: Float32Array | null = null;
  private listeners = new Set<() => void>();
  unread = new Set<string>(); // uploads the vision models have not finished
  subjects = new Map<string, Float32Array>(); // patch masks of images that were added
  parts = new Map<string, Int8Array>(); // what every part of an added image looks like
  onSubject: ((id: string) => void) | null = null; // the stage makes the cell again

  onChange(fn: () => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  rev = 0; // counts every change to the images
  private emit() {
    this.rev++;
    this.readings.clear();
    for (const fn of this.listeners) fn();
  }

  indexOf = (id: string) => this.index.get(id) ?? -1;
  get = (id: string): SpaceItem | undefined => this.items[this.indexOf(id)];

  setColours(id: string, rgba: ArrayLike<number>) {
    this.colours.set(id, readColours(rgba));
  }
  coloursReady() {
    this.colourRev++;
    this.emit();
  }
  // `rgba` is the 128 px rendition with the subject mask as alpha.
  setLook(ref: string, rgba: ArrayLike<number>, aspect: number) {
    this.looks.set(ref, readLook(rgba, aspect));
    if (!this.measures.has(ref) && this.index.has(ref)) this.measures.set(ref, measure(rgba, aspect));
  }
  // Versions are looked at when they are first drawn (see specimen.ts).
  lookOf = (ref: string): Look => this.looks.get(ref) ?? PLAIN_LOOK;
  hasLook = (ref: string) => this.looks.has(ref);
  coloursOf(id: string): ColourRead | undefined {
    return this.colours.get(id);
  }

  wordsOf = (i: number): Float32Array => {
    const it = this.items[i];
    let z = this.words.get(it.id);
    if (!z) this.words.set(it.id, (z = this.unread.has(it.id) ? new Float32Array(TERMS.length) : readWords(it.siglip)));
    return z;
  };

  axesOf(i: number): number[] {
    const it = this.items[i];
    let a = this.axes.get(it.id);
    if (!a) this.axes.set(it.id, (a = this.unread.has(it.id) ? readAxes(new Float32Array(it.siglip.length)).map(() => 0) : readAxes(it.siglip)));
    return a;
  }

  // Add an image before the models have read it. It can be moved and combined
  // at once; words and neighbours arrive when `read` is called.
  addUnread(id: string, thumb: string, w: number, h: number, video?: string) {
    if (this.index.has(id)) return;
    const like = space.items[0];
    const item: SpaceItem = {
      id, thumb, w, h, file: video, kind: video ? "video" : "image",
      siglip: new Float32Array(like.siglip.length), fused: new Float32Array(like.fused.length),
      hub: 0, textHub: 0, pos: [0, 0, 0], cluster: 0, tags: [],
    };
    this.items = [...this.items, item];
    this.index.set(id, this.items.length - 1);
    this.unread.add(id);
    this.emit();
  }

  read(id: string, siglip: Float32Array, dino: Float32Array, subject?: Float32Array) {
    const i = this.indexOf(id);
    if (i < 0) return;
    if (subject) this.subjects.set(id, subject);
    const fused = fusedVector(siglip, dino);
    const board = this.items.slice(0, this.boardSize);
    const next = this.items.slice();
    next[i] = { ...next[i], siglip, fused, ...placeUpload(fused, board) };
    this.items = next;
    this.unread.delete(id);
    this.words.delete(id);
    this.axes.delete(id);
    this.emit();
    if (subject) this.onSubject?.(id);
  }

  // Similarity of a sample of image pairs, sorted. Turns a raw cosine into
  // "more alike than x % of the board".
  get pairs(): Float32Array {
    if (!this.pairSample) {
      const n = this.boardSize;
      const out: number[] = [];
      for (let a = 0; a < n; a += 2) for (let b = a + 1; b < n; b += 3) out.push(dot(this.items[a].fused, this.items[b].fused));
      this.pairSample = Float32Array.from(out).sort();
    }
    return this.pairSample;
  }

  // ---- directions -------------------------------------------------------------

  version(doc: Doc, id: string): Version | undefined {
    for (const d of Object.values(doc.directions)) {
      const v = d.versions.find((x) => x.id === id);
      if (v) return v;
    }
    return undefined;
  }

  material(doc: Doc, ref: string): Material | null {
    if (isVersion(ref)) {
      const v = this.version(doc, ref);
      if (!v) return null;
      const r = this.reading(doc, v);
      return { ref, z: r.z, fused: r.target, swatches: r.palette };
    }
    const i = this.indexOf(ref);
    if (i < 0) return null;
    return {
      ref,
      z: this.wordsOf(i),
      fused: this.unread.has(ref) ? null : this.items[i].fused,
      swatches: this.colours.get(ref)?.swatches ?? [],
    };
  }

  materials(doc: Doc, v: Version): { materials: Material[]; weights: number[] } {
    const materials: Material[] = [];
    const weights: number[] = [];
    for (const s of v.sources) {
      const m = this.material(doc, s.ref);
      if (!m) continue;
      materials.push(m);
      weights.push(s.weight);
    }
    return { materials, weights };
  }

  // Who gives what, and the ways to mix in order of fit.
  suggest(doc: Doc, refs: string[]): Suggestion {
    return suggest(refs.map((ref) => ({ ref, look: this.lookOf(ref), z: this.material(doc, ref)?.z ?? new Float32Array(TERMS.length), swatches: this.material(doc, ref)?.swatches ?? [] })));
  }

  // Every role of a version, filled in where the version leaves it open.
  roles(doc: Doc, v: Version): Record<Role, string> {
    const refs = v.sources.map((s) => s.ref);
    const free = ROLES.some((r) => !v.roles[r] || !refs.includes(v.roles[r]!)) ? this.suggest(doc, refs).roles : null;
    const out = {} as Record<Role, string>;
    for (const r of ROLES) out[r] = v.roles[r] && refs.includes(v.roles[r]!) ? v.roles[r]! : free![r];
    return out;
  }

  reading(doc: Doc, v: Version): Reading {
    const roles = this.roles(doc, v);
    const key = JSON.stringify([v.sources, v.params, v.treat, v.mix, roles]);
    const hit = this.readings.get(key);
    if (hit) return hit;
    const { materials, weights } = this.materials(doc, v);
    const board = this.items.slice(0, this.boardSize);
    const target = targetVector(materials, weights);
    const around = v.params.interpretation > 0.05 ? ringWords(target, board, this.wordsOf, new Set(this.images(doc, v.id))) : null;
    const r = synthesize(materials, weights, v.params, v.treat, around, { roles, mix: v.mix });
    if (this.readings.size > 400) this.readings.clear();
    this.readings.set(key, r);
    return r;
  }

  // The images behind a version, through any directions it was made from.
  images(doc: Doc, ref: string, depth = 0): string[] {
    if (!isVersion(ref)) return [ref];
    const v = this.version(doc, ref);
    if (!v || depth > 6) return [];
    return [...new Set(v.sources.flatMap((s) => this.images(doc, s.ref, depth + 1)))];
  }
}

