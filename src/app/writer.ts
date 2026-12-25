// Client for the optional writing model (src/app/api/llm). Every function does
// nothing when no key is configured, so the app never depends on it.

import { colourName, hex } from "./colour";
import { TERMS } from "./lexicon";
import { store } from "./store";
import { promptOf, treatmentWords } from "./synth";
import { isVersion, type Version, type Words } from "./types";

export interface Abilities {
  write: boolean;
  picture: boolean;
  known: boolean; // the server has answered
}

let abilities: Promise<Abilities> | null = null;
export function writerAbilities(): Promise<Abilities> {
  abilities ??= fetch("/api/llm")
    .then((r) => (r.ok ? r.json() : { write: false, picture: false }))
    .catch(() => ({ write: false, picture: false }))
    .then((a) => ({ ...a, known: true }));
  return abilities;
}

export async function post<T>(body: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch("/api/llm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `Error ${res.status}`);
  return res.json();
}

export async function small(url: string, size = 384): Promise<string> {
  const bitmap = await createImageBitmap(await (await fetch(url)).blob());
  const s = Math.min(1, size / Math.max(bitmap.width, bitmap.height));
  const c = document.createElement("canvas");
  c.width = Math.max(24, Math.round(bitmap.width * s));
  c.height = Math.max(24, Math.round(bitmap.height * s));
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(bitmap, 0, 0, c.width, c.height);
  bitmap.close();
  return c.toDataURL("image/jpeg", 0.8);
}

type Snap = (v: Version, size?: number) => string;

function sourceImages(v: Version, snap: Snap): Promise<string[]> {
  return Promise.all(
    v.sources.map((s) => {
      if (isVersion(s.ref)) return snap(store.lib.version(store.doc, s.ref)!, 512);
      return small(store.lib.get(s.ref)!.thumb);
    })
  );
}

const topWords = (z: Float32Array, n: number) => TERMS.map((_, i) => i).sort((a, b) => z[b] - z[a]).slice(0, n).map((i) => TERMS[i].label);

// Write the text of a version. The person's edits go along as fixed points.
export async function writeVersion(v: Version, snap: Snap, signal: AbortSignal): Promise<void> {
  const reading = store.lib.reading(store.doc, v);
  const { materials } = store.lib.materials(store.doc, v);
  const words = await post<Words>({
    task: "direction",
    images: await sourceImages(v, snap),
    sources: v.sources.map((s, i) => ({ share: s.weight * 100, words: materials[i] ? topWords(materials[i].z, 7) : [] })),
    measured: topWords(reading.z, 16),
    palette: reading.palette.map((p) => `${hex(p.lab)} ${colourName(p.lab)}`),
    tension: reading.tension ?? [],
    sliders: treatmentWords(v.params, v.treat, v.sources.length > 1),
    // The lines of the prompt that say what each image gives and how they join.
    how: promptOf(reading, v).split("\n").filter((l) => /^(References|Combine): /.test(l)).join(" "),
    keep: v.edits,
  }, signal);
  if (!signal.aborted) store.attach(v.id, { words });
}

// Make a picture from the prompt and return it as a file.
export async function makePicture(v: Version, snap: Snap): Promise<Blob> {
  const { image } = await post<{ image: string }>({
    task: "picture",
    prompt: promptOf(store.lib.reading(store.doc, v), v),
    images: await sourceImages(v, snap),
  });
  const bytes = Uint8Array.from(atob(image), (c) => c.charCodeAt(0));
  const type = bytes[0] === 0x89 ? "image/png" : bytes[0] === 0x52 ? "image/webp" : "image/jpeg";
  return new Blob([bytes], { type });
}

export async function observeTaste(): Promise<string> {
  const t = store.taste;
  const { line } = await post<{ line: string }>({
    task: "observe",
    words: t.words.slice(0, 16).map((w) => `${TERMS[w.i].label} ${w.score.toFixed(2)}`),
    opposites: t.contradictions.map((c) => `${c.a} and ${c.b}`),
  });
  return line;
}
