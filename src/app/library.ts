// Every image the app knows: the board from space.json plus uploads and
// renders. Holds what the models and the pixels say about each one, and turns
// any reference (image or version) into material for synthesis.

import { dot } from "@/lib/vectors";
import { readColours, type ColourRead } from "./colour";
import { readAxes, readWords, TERMS } from "./lexicon";
import { fusedVector, loadSpace, placeUpload, type SpaceCluster, type SpaceItem } from "./space";
import { ringWords, synthesize, targetVector, type Material, type Reading } from "./synth";
import { isVersion, type Doc, type Version } from "./types";

export const ATLAS = { url: "/atlas.webp", cell: 128, cols: 16 };

const space = loadSpace();

export class Library {
  items: SpaceItem[] = space.items;
  clusters: SpaceCluster[] = space.clusters;
  readonly boardSize = space.items.length;
  private index = new Map(space.items.map((it, i) => [it.id, i]));
  private words = new Map<string, Float32Array>();
  private axes = new Map<string, number[]>();
  private colours = new Map<string, ColourRead>();
  private readings = new Map<string, Reading>();
  private pairSample: Float32Array | null = null;
  private listeners = new Set<() => void>();
  unread = new Set<string>(); // uploads the vision models have not finished

  onChange(fn: () => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  private emit() {
    this.readings.clear();
    for (const fn of this.listeners) fn();
  }

  indexOf = (id: string) => this.index.get(id) ?? -1;
  get = (id: string): SpaceItem | undefined => this.items[this.indexOf(id)];

  setColours(id: string, rgba: ArrayLike<number>) {
    this.colours.set(id, readColours(rgba));
  }
  coloursReady() {
    this.emit();
  }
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

  read(id: string, siglip: Float32Array, dino: Float32Array) {
    const i = this.indexOf(id);
    if (i < 0) return;
    const fused = fusedVector(siglip, dino);
    const board = this.items.slice(0, this.boardSize);
    const next = this.items.slice();
    next[i] = { ...next[i], siglip, fused, ...placeUpload(fused, board) };
    this.items = next;
    this.unread.delete(id);
    this.words.delete(id);
    this.axes.delete(id);
    this.emit();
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

  reading(doc: Doc, v: Version): Reading {
    const key = JSON.stringify([v.sources, v.params, v.treat]);
    const hit = this.readings.get(key);
    if (hit) return hit;
    const { materials, weights } = this.materials(doc, v);
    const board = this.items.slice(0, this.boardSize);
    const target = targetVector(materials, weights);
    const around = v.params.interpretation > 0.05 ? ringWords(target, board, this.wordsOf, new Set(this.images(doc, v.id))) : null;
    const r = synthesize(materials, weights, v.params, v.treat, around);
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

