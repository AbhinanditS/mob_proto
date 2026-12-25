// A study: many options for one set of images, in rounds. The person picks and
// says what should change, and the next round starts from there.
//
// Two models do the work, both behind src/app/api/llm. The writing model looks
// at the images and proposes ideas: one specific thing each, not a mixture. The
// image model then draws every idea with the same images as references.

import * as idb from "./idb";
import { TERMS } from "./lexicon";
import { store } from "./store";
import { isVersion, uid, type Version } from "./types";
import { post, small } from "./writer";

export const MAKES = [
  ["any", "Anything"], ["poster", "Poster"], ["app", "App"], ["site", "Website"], ["pack", "Pack"], ["object", "Object"], ["cover", "Cover"], ["logo", "Logo"], ["space", "Space"], ["pattern", "Pattern"],
] as const;
export type Make = (typeof MAKES)[number][0];
export const makeName = (m: Make) => MAKES.find(([k]) => k === m)![1];

export const TAKES = ["layout", "subject", "colour", "material", "type", "mood"] as const;
export type Take = (typeof TAKES)[number];

export interface Option {
  id: string;
  title: string;
  line: string; // what comes from where
  prompt: string;
  state: "wait" | "done" | "failed";
  w?: number;
  h?: number;
}

export interface Round {
  id: string;
  t: number;
  make: Make;
  note: string; // the person's direction, in their words
  picks: string[]; // options of earlier rounds that this one starts from
  state: "thinking" | "open" | "failed";
  options: Option[];
  steer: string[]; // directions the model suggests next
}

export interface Study {
  id: string;
  sources: string[];
  takes: Record<string, Take[]>; // source → what to take from it; nothing means all
  make: Make;
  note: string;
  picks: string[];
  rounds: Round[];
  kept: Record<string, string>; // option → image on the table
}

export const PER_ROUND = 8;
export const MAX_REFS = 5; // the image model takes five
const AT_ONCE = 4;
const REF_SIZE = 768; // px, long side
const clean = (note: string) => note.trim().replace(/\s+/g, " ").slice(0, 400);

export const optionsOf = (s: Study) => s.rounds.flatMap((r) => r.options);
export const optionOf = (s: Study, id: string) => optionsOf(s).find((o) => o.id === id);

// The images a round looks at: picks first, because it starts from them.
export function refsOf(s: Pick<Study, "sources" | "picks">): { kind: "source" | "pick"; id: string }[] {
  const picks = s.picks.slice(-3).map((id) => ({ kind: "pick" as const, id }));
  return [...picks, ...s.sources.map((id) => ({ kind: "source" as const, id }))].slice(0, MAX_REFS);
}

// Colour and mood can be said in words. The image itself would bring its
// subject and layout along, so it is not sent to the image model.
export const wordsOnly = (takes: Take[] | undefined) => !!takes?.length && takes.every((t) => t === "colour" || t === "mood");

// What was asked, picked and passed over, for the writing model.
export function historyOf(s: Study) {
  return s.rounds.slice(-3).map((r, i, list) => {
    const next = i < list.length - 1 ? list[i + 1].picks : s.picks;
    return {
      make: r.make === "any" ? "" : makeName(r.make), note: r.note,
      picked: r.options.filter((o) => next.includes(o.id)).map((o) => `${o.title}: ${o.line}`),
      passed: r.options.filter((o) => !next.includes(o.id)).map((o) => o.title),
    };
  });
}

// The same direction as one text, for any other image tool.
export function briefOf(s: Study, wordsFor: (ref: string) => string[]): string {
  const lines = [
    `Make ${s.make === "any" ? "one designed thing" : `one ${makeName(s.make).toLowerCase()}`} from the ${s.sources.length === 1 ? "attached image" : `${s.sources.length} attached images`}. Find one specific idea that needs ${s.sources.length === 1 ? "it" : "all of them"}. Do not put one image on top of another.`,
    ...s.sources.map((ref, i) => {
      const t = s.takes[ref] ?? [];
      const words = wordsFor(ref);
      return `Image ${i + 1}: take ${t.length ? `only the ${t.join(", ")}` : "what is strongest"}${words.length ? ` (${words.join(", ")})` : ""}.`;
    }),
  ];
  if (s.note.trim()) lines.push(`Direction: ${clean(s.note)}`);
  return lines.join("\n");
}

export const topWords = (z: Float32Array | undefined, n: number) =>
  z ? TERMS.map((_, i) => i).sort((a, b) => z[b] - z[a]).slice(0, n).map((i) => TERMS[i].label) : [];

interface Ideas {
  steer?: string[];
  ideas?: { title: string; line: string; prompt: string }[];
}

class Studies {
  list: Study[] = [];
  // Draws a version of an old direction, when one is used as a source.
  snap: ((v: Version, size?: number) => string) | null = null;
  private urls = new Map<string, string>();
  private asked = new Set<string>();
  private listeners = new Set<() => void>();
  private rev = 0;
  private loaded = false;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  snapshot = () => this.rev;
  private emit() {
    this.rev++;
    for (const fn of this.listeners) fn();
  }

  async load() {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const saved = (await idb.get<Study[]>("state", "studies")) ?? [];
      const known = (ref: string) => (isVersion(ref) ? !!store.lib.version(store.doc, ref) : store.lib.indexOf(ref) >= 0);
      // Work that was under way when the page closed can be started again.
      const stopped = saved.filter((s) => s.sources.every(known)).map((s) => ({
        ...s,
        rounds: s.rounds.map((r) => ({ ...r, state: r.state === "thinking" ? ("failed" as const) : r.state, options: r.options.map((o) => (o.state === "wait" ? { ...o, state: "failed" as const } : o)) })),
      }));
      this.list = [...this.list, ...stopped];
      this.emit();
    } catch (err) {
      console.warn("Studies not restored:", err);
    }
  }

  private save() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(this.flush, 300);
  }
  flush = () => {
    if (this.loaded) idb.put("state", "studies", this.list.filter((s) => s.rounds.length)).catch((err) => console.warn("Studies not saved:", err));
  };

  get = (id: string | null) => this.list.find((s) => s.id === id);

  // The study for these images: the one that exists, or a new one.
  open(refs: string[]): Study {
    const sources = [...new Set(refs)].slice(0, MAX_REFS);
    const same = (s: Study) => s.sources.length === sources.length && sources.every((r) => s.sources.includes(r));
    // An image that came out of a study leads back to it.
    const origin = sources.length === 1 ? this.list.find((s) => Object.values(s.kept).includes(sources[0])) : undefined;
    const found = this.list.find(same) ?? origin;
    if (found) return found;
    const s: Study = { id: uid("s"), sources, takes: {}, make: "any", note: "", picks: [], rounds: [], kept: {} };
    this.list = [s, ...this.list];
    this.emit();
    return s;
  }

  change(id: string, fn: (s: Study) => Partial<Study>) {
    this.list = this.list.map((s) => (s.id === id ? { ...s, ...fn(s) } : s));
    this.save();
    this.emit();
  }
  private changeRound(id: string, round: string, fn: (r: Round) => Partial<Round>) {
    this.change(id, (s) => ({ rounds: s.rounds.map((r) => (r.id === round ? { ...r, ...fn(r) } : r)) }));
  }
  private changeOption(id: string, option: string, change: Partial<Option>) {
    this.change(id, (s) => ({ rounds: s.rounds.map((r) => (r.options.some((o) => o.id === option) ? { ...r, options: r.options.map((o) => (o.id === option ? { ...o, ...change } : o)) } : r)) }));
  }

  toggleTake(id: string, ref: string, take: Take) {
    this.change(id, (s) => {
      const now = s.takes[ref] ?? [];
      return { takes: { ...s.takes, [ref]: now.includes(take) ? now.filter((t) => t !== take) : [...now, take] } };
    });
  }

  pick(id: string, option: string) {
    const s = this.get(id);
    if (!s || optionOf(s, option)?.state !== "done") return;
    const on = !s.picks.includes(option);
    if (on) store.signal("keep", s.sources);
    this.change(id, () => ({ picks: on ? [...s.picks, option] : s.picks.filter((p) => p !== option) }));
  }

  // A suggested direction goes into the text, where it can be edited.
  say(id: string, words: string) {
    this.change(id, (s) => {
      const parts = s.note.split(",").map((x) => x.trim()).filter(Boolean);
      return { note: (parts.includes(words) ? parts.filter((p) => p !== words) : [...parts, words]).join(", ") };
    });
  }

  // ---- pictures -----------------------------------------------------------------

  // The picture of an option. Read from storage on first use.
  url(option: Option): string | undefined {
    const hit = this.urls.get(option.id);
    if (hit || option.state !== "done" || this.asked.has(option.id)) return hit;
    this.asked.add(option.id);
    idb.get<Blob>("state", `option:${option.id}`).then((blob) => {
      if (!blob) return;
      this.urls.set(option.id, URL.createObjectURL(blob));
      this.emit();
    }).catch((err) => console.warn("Picture not read:", err));
    return undefined;
  }

  private async image(ref: { kind: "source" | "pick"; id: string }, size = REF_SIZE): Promise<string> {
    if (ref.kind === "pick") {
      const url = this.urls.get(ref.id) ?? URL.createObjectURL((await idb.get<Blob>("state", `option:${ref.id}`))!);
      this.urls.set(ref.id, url);
      return small(url, size);
    }
    if (isVersion(ref.id)) return this.snap!(store.lib.version(store.doc, ref.id)!, 512);
    return small(store.lib.get(ref.id)!.thumb, size);
  }

  // ---- rounds -------------------------------------------------------------------

  async go(id: string): Promise<void> {
    const s = this.get(id);
    if (!s || s.rounds.some((r) => r.state === "thinking")) return;
    const round: Round = { id: uid("r"), t: Date.now(), make: s.make, note: clean(s.note), picks: s.picks, state: "thinking", options: [], steer: [] };
    // The history is read before the picks move into the new round.
    const history = historyOf(s);
    store.signal("combine", s.sources);
    this.change(id, () => ({ rounds: [...s.rounds.filter((r) => r.state !== "failed"), round], picks: [], note: "" }));
    try {
      const refs = refsOf(s);
      const images = await Promise.all(refs.map((r) => this.image(r)));
      const out = await post<Ideas>({
        task: "ideas", n: PER_ROUND, images, make: s.make === "any" ? "" : makeName(s.make), note: round.note, history,
        refs: refs.map((r) => ({
          is: r.kind === "pick" ? "picked option" : "source",
          title: r.kind === "pick" ? optionOf(s, r.id)?.title : "",
          take: r.kind === "source" ? (s.takes[r.id] ?? []) : [],
          words: r.kind === "source" ? topWords(store.lib.material(store.doc, r.id)?.z, 6) : [],
        })),
      });
      const options = (out.ideas ?? []).filter((i) => i?.prompt && i.title).slice(0, PER_ROUND).map((i): Option => ({ id: uid("p"), title: i.title, line: i.line ?? "", prompt: i.prompt, state: "wait" }));
      if (!options.length) throw new Error("No ideas in the answer");
      this.changeRound(id, round.id, () => ({ state: "open", options, steer: (out.steer ?? []).slice(0, 5) }));
      const shown = images.filter((_, i) => !(refs[i].kind === "source" && wordsOnly(s.takes[refs[i].id])));
      const queue = options.slice();
      await Promise.all(Array.from({ length: AT_ONCE }, async () => {
        for (let o = queue.shift(); o; o = queue.shift()) await this.drawOne(id, o, shown);
      }));
    } catch (err) {
      console.warn("Round failed:", err);
      // Give the picks and the words back, so that nothing has to be said twice.
      this.changeRound(id, round.id, () => ({ state: "failed" }));
      this.change(id, (now) => ({ picks: now.picks.length ? now.picks : round.picks, note: now.note || round.note }));
    }
  }

  private async drawOne(id: string, o: Option, images: string[]) {
    try {
      const { image } = await post<{ image: string }>({ task: "option", prompt: o.prompt, images });
      const bytes = Uint8Array.from(atob(image), (c) => c.charCodeAt(0));
      const blob = new Blob([bytes], { type: bytes[0] === 0x89 ? "image/png" : bytes[0] === 0x52 ? "image/webp" : "image/jpeg" });
      const bitmap = await createImageBitmap(blob);
      const size = { w: bitmap.width, h: bitmap.height };
      bitmap.close();
      this.urls.set(o.id, URL.createObjectURL(blob));
      idb.put("state", `option:${o.id}`, blob).catch((err) => console.warn("Picture not saved:", err));
      this.changeOption(id, o.id, { state: "done", ...size });
    } catch (err) {
      console.warn("Option not drawn:", err);
      this.changeOption(id, o.id, { state: "failed" });
    }
  }

  async retry(id: string, option: string) {
    const s = this.get(id);
    const round = s?.rounds.find((r) => r.options.some((o) => o.id === option));
    if (!s || !round) return;
    this.changeOption(id, option, { state: "wait" });
    const refs = refsOf({ sources: s.sources, picks: round.picks }).filter((r) => !(r.kind === "source" && wordsOnly(s.takes[r.id])));
    try {
      await this.drawOne(id, optionOf(s, option)!, await Promise.all(refs.map((r) => this.image(r))));
    } catch (err) {
      console.warn("Option not drawn:", err);
      this.changeOption(id, option, { state: "failed" });
    }
  }

  async blob(option: string): Promise<Blob | undefined> {
    const url = this.urls.get(option);
    return url ? (await fetch(url)).blob() : idb.get<Blob>("state", `option:${option}`);
  }

  // The picked options become images on the table, once each.
  async keep(id: string): Promise<string[]> {
    const s = this.get(id);
    if (!s) return [];
    const made: string[] = [];
    for (const p of s.picks) {
      const o = optionOf(s, p);
      const blob = !s.kept[p] && o ? await this.blob(p) : undefined;
      if (!blob || !o?.w || !o.h) continue;
      const image = await store.addUpload({ blob, w: o.w, h: o.h });
      made.push(image);
      this.change(id, (now) => ({ kept: { ...now.kept, [p]: image } }));
    }
    return made;
  }
}

export const studies = new Studies();
