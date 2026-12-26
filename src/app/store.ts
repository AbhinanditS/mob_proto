// App state. One immutable document with undo, one interaction log, and the
// draft of a version while a slider is held. Saved to IndexedDB, on this
// device only.

import * as idb from "./idb";
import { embedImage } from "./embed";
import { Library } from "./library";
import { LOG_LIMIT, readTaste, type Signal, type SignalKind, type Taste } from "./taste";
import {
  clamp, isVersion, lerp, mainMix, uid, upgrade, VARIANTS,
  type Direction, type Doc, type MixKey, type Params, type Placed, type Role, type Source, type Table, type Treatment, type VariantKey, type Version, type Words,
} from "./types";

export const TILE = 190; // default width of a direction, in table units
const AREA = 150 * 150; // every new image covers about the same area
const UNDO_LIMIT = 80;
const COALESCE_MS = 8000;
export const MAX_SOURCES = 5;

export interface Upload {
  id: string;
  blob: Blob;
  video?: Blob;
  w: number;
  h: number;
  siglip?: Float32Array;
  dino?: Float32Array;
  subject?: Float32Array; // where the subject is, from the vision model
  parts?: Int8Array; // what every part looks like, from the same model
}

const emptyTable = (): Table => ({ id: uid("t"), objects: [], links: [], t: Date.now() });

function firstDoc(): Doc {
  const t = emptyTable();
  return { tables: [t], table: t.id, directions: {}, saved: [] };
}

export const defaultWidth = (aspect: number) => clamp(Math.sqrt(AREA * aspect), 84, 230);

class Store {
  lib = new Library();
  doc: Doc = firstDoc();
  log: Signal[] = [];
  draft: { dir: string; version: Version } | null = null;
  loaded = false;
  restored = false; // true when an earlier session was found

  private past: Doc[] = [];
  private future: Doc[] = [];
  private listeners = new Set<() => void>();
  private rev = 0;
  private tasteCache: { key: string; taste: Taste } | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private urls = new Map<string, string>();

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  snapshot = () => this.rev;
  emit() {
    this.rev++;
    for (const fn of this.listeners) fn();
  }

  // ---- saving -----------------------------------------------------------------

  private loading: Promise<void> | null = null;
  load(): Promise<void> {
    return (this.loading ??= this.restore());
  }

  private async restore() {
    this.lib.onChange(() => this.emit());
    try {
      const [doc, log, uploads] = await Promise.all([
        idb.get<Doc>("state", "doc"), idb.get<Signal[]>("state", "log"), idb.all<Upload>("uploads"),
      ]);
      for (const u of uploads) this.restoreUpload(u);
      if (doc?.tables?.length) {
        this.doc = this.repair(doc);
        this.restored = this.table.objects.length > 0;
      }
      if (log) this.log = log;
    } catch (err) {
      console.warn("Starting without saved work:", err); // private mode, or storage blocked
    }
    this.loaded = true;
    this.emit();
  }

  // Drop references to images that no longer exist (the board was rebuilt).
  private repair(doc: Doc): Doc {
    const known = (ref: string) => isVersion(ref) || this.lib.indexOf(ref) >= 0;
    const tables = doc.tables.map((t) => {
      const objects = t.objects.filter((o) => (o.kind === "image" ? known(o.ref) : doc.directions[o.ref]));
      const ids = new Set(objects.map((o) => o.id));
      return { ...t, objects, links: t.links.filter(([a, b]) => ids.has(a) && ids.has(b)) };
    });
    const directions = Object.fromEntries(Object.entries(doc.directions).map(([k, d]) => [k, { ...d, versions: d.versions.map(upgrade) }]));
    return { ...doc, directions, tables, saved: doc.saved.filter(known), table: tables.some((t) => t.id === doc.table) ? doc.table : tables[0].id };
  }

  private persist() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.flush(), 400);
  }

  flush = () => {
    if (!this.loaded) return;
    Promise.all([idb.put("state", "doc", this.doc), idb.put("state", "log", this.log)]).catch((err) => console.warn("Not saved:", err));
  };

  private commit(doc: Doc, undoable = true) {
    if (doc === this.doc) return;
    if (undoable) {
      this.past.push(this.doc);
      if (this.past.length > UNDO_LIMIT) this.past.shift();
      this.future = [];
    }
    this.doc = doc;
    this.persist();
    this.emit();
  }

  get canUndo() {
    return this.past.length > 0;
  }
  undo() {
    const prev = this.past.pop();
    if (!prev) return;
    this.future.push(this.doc);
    this.draft = null;
    this.commit(prev, false);
  }
  redo() {
    const next = this.future.pop();
    if (!next) return;
    this.past.push(this.doc);
    this.commit(next, false);
  }

  // ---- signals ----------------------------------------------------------------

  signal(k: SignalKind, refs: string[], extra: Partial<Signal> = {}) {
    const ids = [...new Set(refs.flatMap((r) => this.lib.images(this.doc, r)))];
    if (ids.length === 0 && !extra.word) return;
    this.log.push({ t: Date.now(), k, ids, ...extra });
    if (this.log.length > LOG_LIMIT) this.log.splice(0, this.log.length - LOG_LIMIT);
    this.persist();
  }

  get taste(): Taste {
    const key = `${this.log.length}|${this.log[this.log.length - 1]?.t ?? 0}|${this.lib.items.length - this.lib.unread.size}`;
    if (this.tasteCache?.key !== key) {
      const images = this.lib.items.map((it, i) => ({ id: it.id, fused: it.fused, z: this.lib.wordsOf(i), axes: this.lib.axesOf(i) }));
      this.tasteCache = { key, taste: readTaste(this.log, images) };
    }
    return this.tasteCache.taste;
  }

  forgetTaste() {
    this.log = [];
    this.persist();
    this.emit();
  }

  // ---- lookups ----------------------------------------------------------------

  get table(): Table {
    return this.doc.tables.find((t) => t.id === this.doc.table) ?? this.doc.tables[0];
  }
  object(id: string): Placed | undefined {
    return this.table.objects.find((o) => o.id === id);
  }
  direction(id: string): Direction | undefined {
    return this.doc.directions[id];
  }
  // The version on show: the draft while a slider is held.
  current(dir: string): Version | undefined {
    if (this.draft?.dir === dir) return this.draft.version;
    const d = this.doc.directions[dir];
    return d?.versions.find((v) => v.id === d.current) ?? d?.versions[0];
  }
  // What an object stands for when it is combined or logged.
  refOf(o: Placed): string {
    return o.kind === "image" ? o.ref : (this.doc.directions[o.ref]?.current ?? "");
  }
  aspect(ref: string): number {
    const it = this.lib.get(ref);
    return it ? clamp(it.w / it.h || 1, 0.42, 2.4) : 1;
  }
  isSaved = (ref: string) => this.doc.saved.includes(ref);

  private withTable(fn: (t: Table) => Table, doc = this.doc): Doc {
    return { ...doc, tables: doc.tables.map((t) => (t.id === doc.table ? { ...fn(t), t: Date.now() } : t)) };
  }

  // ---- objects ----------------------------------------------------------------

  place(ref: string, x: number, y: number, w = defaultWidth(this.aspect(ref))): string {
    const o: Placed = { id: uid("o"), kind: "image", ref, x, y, w, rot: 0 };
    if (isVersion(ref)) {
      // A saved version comes back as its own direction, with its history.
      const v = this.lib.version(this.doc, ref);
      if (!v) return "";
      const dir: Direction = { id: uid("d"), versions: [v], current: v.id };
      const obj: Placed = { ...o, kind: "direction", ref: dir.id, w: TILE };
      this.commit(this.withTable((t) => ({ ...t, objects: [...t.objects, obj] }), { ...this.doc, directions: { ...this.doc.directions, [dir.id]: dir } }));
      this.signal("revisit", [ref]);
      return obj.id;
    }
    this.commit(this.withTable((t) => ({ ...t, objects: [...t.objects, o] })));
    this.signal("pull", [ref]);
    return o.id;
  }

  remove(ids: string[]) {
    const gone = new Set(ids);
    const objects = this.table.objects.filter((o) => gone.has(o.id));
    if (objects.length === 0) return;
    for (const o of objects) this.signal(o.kind === "image" ? "discard" : "reject", [this.refOf(o)]);
    this.commit(this.withTable((t) => ({
      ...t,
      objects: t.objects.filter((o) => !gone.has(o.id)),
      links: t.links.filter(([a, b]) => !gone.has(a) && !gone.has(b)),
    })));
  }

  // The tray toggles: a second tap takes the image off again. This is not a
  // dislike, so it leaves no signal.
  unplace(ref: string) {
    const o = this.table.objects.find((x) => x.kind === "image" && x.ref === ref);
    if (o) this.commit(this.withTable((t) => ({ ...t, objects: t.objects.filter((x) => x.id !== o.id), links: t.links.filter((l) => !l.includes(o.id)) })));
  }

  duplicate(ids: string[]): string[] {
    const copies: Placed[] = [];
    const directions = { ...this.doc.directions };
    for (const o of this.table.objects) {
      if (!ids.includes(o.id)) continue;
      const copy = { ...o, id: uid("o"), x: o.x + 26, y: o.y + 26 };
      if (o.kind === "direction") {
        const d = directions[o.ref];
        const own: Direction = { ...d, id: uid("d") };
        directions[own.id] = own;
        copy.ref = own.id;
      }
      copies.push(copy);
      this.signal("duplicate", [this.refOf(o)]);
    }
    this.commit(this.withTable((t) => ({ ...t, objects: [...t.objects, ...copies] }), { ...this.doc, directions }));
    return copies.map((c) => c.id);
  }

  // The end of a drag: new places, z-order, and the links that formed or broke.
  settle(moved: Map<string, Partial<Placed>>, links: [string, string][] | null) {
    const before = this.table.links;
    this.commit(this.withTable((t) => ({
      ...t,
      objects: [
        ...t.objects.filter((o) => !moved.has(o.id)),
        ...t.objects.filter((o) => moved.has(o.id)).map((o) => ({ ...o, ...moved.get(o.id) })),
      ],
      links: links ?? t.links,
    })));
    for (const [a, b] of links ?? []) {
      if (before.some((l) => l.includes(a) && l.includes(b))) continue;
      const A = this.object(a);
      const B = this.object(b);
      if (A && B) this.signal("link", [this.refOf(A), this.refOf(B)]);
    }
  }

  // ---- directions -------------------------------------------------------------

  private newVersion(sources: Source[], from: Partial<Version>): Version {
    const total = sources.reduce((s, x) => s + x.weight, 0) || 1;
    return {
      id: uid("v"), parents: [], params: { ...this.taste.defaults }, treat: {}, seed: Math.floor(Math.random() * 1e6), edits: {}, by: "combine", t: Date.now(),
      mix: { press: 1 }, roles: {},
      ...from,
      sources: sources.map((s) => ({ ...s, weight: s.weight / total })),
    };
  }

  // The ways to mix, best fit first. Among the close ones, the one this person
  // has kept most often goes to the front.
  mixOrder(refs: string[]): MixKey[] {
    const { order } = this.lib.suggest(this.doc, refs);
    const kept = this.taste.mixes;
    const front = order.slice(0, 3).sort((a, b) => (kept[b] ?? 0) - (kept[a] ?? 0));
    return [...front, ...order.slice(3)];
  }

  // Combine objects into one direction. The objects become its sources.
  combine(ids: string[], x: number, y: number): string | null {
    const parts = this.table.objects.filter((o) => ids.includes(o.id));
    const refs = [...new Set(parts.map((o) => this.refOf(o)))].slice(0, MAX_SOURCES);
    if (refs.length < 2) return null;
    this.signal("combine", refs);
    const v = this.newVersion(refs.map((ref) => ({ ref, weight: 1 })), {
      parents: refs.filter(isVersion), roles: this.lib.suggest(this.doc, refs).roles, mix: { [this.mixOrder(refs)[0]]: 1 },
    });
    const dir: Direction = { id: uid("d"), versions: [v], current: v.id };
    const obj: Placed = { id: uid("o"), kind: "direction", ref: dir.id, x, y, w: TILE, rot: 0 };
    // Only what became a source leaves the table; a sixth image stays.
    const gone = new Set(parts.filter((o) => refs.includes(this.refOf(o))).map((o) => o.id));
    this.commit(this.withTable(
      (t) => ({ ...t, objects: [...t.objects.filter((o) => !gone.has(o.id)), obj], links: t.links.filter(([a, b]) => !gone.has(a) && !gone.has(b)) }),
      { ...this.doc, directions: { ...this.doc.directions, [dir.id]: dir } }
    ));
    return obj.id;
  }

  private setDirection(d: Direction, undoable = true) {
    this.commit({ ...this.doc, directions: { ...this.doc.directions, [d.id]: d } }, undoable);
  }

  private append(dir: string, v: Version, choose = true) {
    const d = this.doc.directions[dir];
    this.setDirection({ ...d, versions: [...d.versions, v], current: choose ? v.id : d.current });
  }

  // Slider moves write a draft; letting go keeps it as a version.
  draftWith(dir: string, change: { params?: Partial<Params>; sources?: Source[]; mix?: Version["mix"] }) {
    const base = this.current(dir);
    if (!base) return;
    this.draft = {
      dir,
      version: { ...base, params: { ...base.params, ...change.params }, sources: change.sources ?? base.sources, mix: change.mix ?? base.mix },
    };
    this.emit();
  }

  keepDraft(by: "tweak" | "blend") {
    const draft = this.draft;
    if (!draft) return;
    this.draft = null;
    const d = this.doc.directions[draft.dir];
    const last = d.versions[d.versions.length - 1];
    const v = { ...draft.version, by, t: Date.now(), words: undefined, render: undefined };
    this.signal("refine", v.sources.map((s) => s.ref), { params: v.params, mix: mainMix(v.mix) });
    // Moving the same slider again within seconds is one change, not many.
    const same = last.id === d.current && last.by === by && Date.now() - last.t < COALESCE_MS && !this.isSaved(last.id) && !this.referenced(last.id);
    if (same) this.setDirection({ ...d, versions: [...d.versions.slice(0, -1), { ...v, id: last.id, parents: last.parents }] });
    else this.append(d.id, { ...v, id: uid("v"), parents: [d.current] });
  }

  private referenced(id: string) {
    return Object.values(this.doc.directions).some((d) => d.versions.some((v) => v.sources.some((s) => s.ref === id) || (v.id !== id && v.parents.includes(id))));
  }

  private child(dir: string, change: Partial<Version>) {
    const base = this.current(dir);
    const d = this.doc.directions[dir];
    if (!base || !d) return;
    this.draft = null;
    const v: Version = { ...base, words: undefined, render: undefined, ...change, id: uid("v"), parents: [d.current], t: Date.now() };
    this.signal("refine", v.sources.map((s) => s.ref), { params: v.params, mix: mainMix(v.mix) });
    this.append(dir, v);
  }

  // Another way to mix the same sources.
  setMix(dir: string, mix: MixKey) {
    if (mainMix(this.current(dir)?.mix ?? {}) !== mix) this.child(dir, { mix: { [mix]: 1 }, by: "mix" });
  }

  // Give a role to the next source.
  passRole(dir: string, role: Role) {
    const v = this.current(dir);
    if (!v) return;
    const roles = this.lib.roles(this.doc, v);
    const refs = v.sources.map((s) => s.ref);
    const next = refs[(refs.indexOf(roles[role]) + 1) % refs.length];
    // Form and material from one image is no combination: the other one moves.
    const swap: Partial<Record<Role, string>> = {};
    if (refs.length > 1 && role === "form" && roles.matter === next) swap.matter = roles.form;
    if (refs.length > 1 && role === "matter" && roles.form === next) swap.form = roles.matter;
    this.child(dir, { roles: { ...roles, ...swap, [role]: next }, by: "mix" });
  }

  setTitle(dir: string, title: string) {
    const d = this.doc.directions[dir];
    if (d && (d.title ?? "") !== title) this.setDirection({ ...d, title: title || undefined });
  }

  // Six readings of the same direction, one toward each quality. The next call
  // gives the other six.
  vary(dir: string): Version[] {
    const d = this.doc.directions[dir];
    const base = this.current(dir)!;
    const p = base.params;
    const move: Record<VariantKey, Partial<Params>> = {
      minimal: { expression: p.expression * 0.35 },
      expressive: { expression: lerp(p.expression, 1, 0.75) },
      organic: { cohesion: lerp(p.cohesion, 1, 0.4) },
      geometric: { contrast: lerp(p.contrast, 1, 0.4) },
      futuristic: { interpretation: lerp(p.interpretation, 1, 0.2) },
      playful: { expression: lerp(p.expression, 1, 0.35), contrast: lerp(p.contrast, 1, 0.3) },
      soft: { contrast: p.contrast * 0.6, depth: p.depth * 0.7 },
      raw: { contrast: lerp(p.contrast, 1, 0.6) },
      retro: { depth: p.depth * 0.6 },
      dark: { contrast: lerp(p.contrast, 1, 0.3) },
      pattern: { depth: p.depth * 0.8 },
      luxe: { depth: lerp(p.depth, 1, 0.4), contrast: lerp(p.contrast, 1, 0.3) },
    };
    const last = d.versions.filter((v) => v.by === "vary" && v.parents.length === 1).slice(-1)[0];
    const second = last && VARIANTS.slice(0, 6).some((k) => (last.treat[k] ?? 0) >= 0.85);
    const page = second ? VARIANTS.slice(6) : VARIANTS.slice(0, 6);
    const made = page.map((k) => ({
      ...this.newVersion(base.sources, { by: "vary", parents: [base.id], mix: base.mix, roles: base.roles, params: { ...p, ...move[k] }, seed: Math.floor(Math.random() * 1e6) }),
      treat: { ...scaleTreat(base.treat, 0.4), [k]: clamp((base.treat[k] ?? 0) + 0.85) },
    }));
    this.setDirection({ ...d, versions: [...d.versions, ...made] });
    return made;
  }

  choose(dir: string, version: string, signal: "keep" | "revisit" = "keep") {
    const d = this.doc.directions[dir];
    if (!d || d.current === version) return;
    const v = d.versions.find((x) => x.id === version);
    if (!v) return;
    this.signal(signal, v.sources.map((s) => s.ref), { params: v.params, mix: mainMix(v.mix) });
    this.setDirection({ ...d, current: version });
  }

  rejectVersion(dir: string, version: string) {
    const d = this.doc.directions[dir];
    const v = d?.versions.find((x) => x.id === version);
    if (!d || !v || d.versions.filter((x) => !x.rejected).length < 2) return;
    this.signal("reject", v.sources.map((s) => s.ref));
    const versions = d.versions.map((x) => (x.id === version ? { ...x, rejected: true } : x));
    this.setDirection({ ...d, versions, current: d.current === version ? (v.parents.find((p) => versions.some((x) => x.id === p)) ?? versions[0].id) : d.current });
  }

  // Combine aspects of two versions of one direction.
  cross(dir: string, a: string, b: string): Version | null {
    const d = this.doc.directions[dir];
    const A = d?.versions.find((v) => v.id === a);
    const B = d?.versions.find((v) => v.id === b);
    if (!A || !B || A === B) return null;
    const treat: Treatment = {};
    for (const k of VARIANTS) treat[k] = Math.max(A.treat[k] ?? 0, B.treat[k] ?? 0) * 0.85;
    const params = { ...A.params };
    for (const k of Object.keys(params) as (keyof Params)[]) params[k] = (A.params[k] + B.params[k]) / 2;
    const weight = new Map<string, number>();
    for (const s of [...A.sources, ...B.sources]) weight.set(s.ref, (weight.get(s.ref) ?? 0) + s.weight);
    const v = this.newVersion([...weight].map(([ref, w]) => ({ ref, weight: w })).slice(0, MAX_SOURCES), { by: "vary", parents: [a, b], params, treat, mix: A.mix, roles: A.roles, edits: { ...B.edits, ...A.edits } });
    this.signal("combine", v.sources.map((s) => s.ref));
    this.append(dir, v);
    return v;
  }

  // Pull one version out to the table as its own direction.
  branch(dir: string, version: string, x: number, y: number): string {
    const v = this.doc.directions[dir].versions.find((q) => q.id === version)!;
    const own: Direction = { id: uid("d"), versions: [v], current: v.id };
    const obj: Placed = { id: uid("o"), kind: "direction", ref: own.id, x, y, w: TILE, rot: 0 };
    this.signal("keep", v.sources.map((s) => s.ref), { params: v.params });
    this.commit(this.withTable((t) => ({ ...t, objects: [...t.objects, obj] }), { ...this.doc, directions: { ...this.doc.directions, [own.id]: own } }));
    return obj.id;
  }

  // Drop an object onto a direction: it becomes one more source.
  absorb(dir: string, objectId: string) {
    const o = this.object(objectId);
    const v = this.current(dir);
    if (!o || !v) return;
    const ref = this.refOf(o);
    if (v.sources.some((s) => s.ref === ref) || v.sources.length >= MAX_SOURCES) return;
    const share = 1 / (v.sources.length + 1);
    // The new image gets something to give: colour or light, from a source that
    // gives more than one thing.
    const roles = this.lib.roles(this.doc, v);
    const spare = (["colour", "light"] as Role[]).find((r) => Object.values(roles).filter((q) => q === roles[r]).length > 1) ?? "colour";
    const next: Version = {
      ...v, roles: { ...roles, [spare]: ref }, id: uid("v"), parents: [v.id], by: "blend", t: Date.now(), words: undefined, render: undefined,
      sources: [...v.sources.map((s) => ({ ...s, weight: s.weight * (1 - share) })), { ref, weight: share }],
    };
    this.signal("combine", next.sources.map((s) => s.ref));
    const d = this.doc.directions[dir];
    this.commit(this.withTable(
      (t) => ({ ...t, objects: t.objects.filter((x) => x.id !== objectId), links: t.links.filter((l) => !l.includes(objectId)) }),
      { ...this.doc, directions: { ...this.doc.directions, [dir]: { ...d, versions: [...d.versions, next], current: next.id } } }
    ));
  }

  // Pull a source out again. With one source left there is no combination, so
  // the direction ends and both sources return to the table.
  detach(objectId: string, ref: string, x: number, y: number): string | null {
    const o = this.object(objectId);
    const v = o && this.current(o.ref);
    if (!o || !v) return null;
    const out = this.asObject(ref, x, y);
    const rest = v.sources.filter((s) => s.ref !== ref);
    if (rest.length < 2) {
      const last = rest.map((s) => this.asObject(s.ref, o.x, o.y));
      const directions = { ...this.doc.directions };
      for (const p of [out, ...last]) if (p.dir) directions[p.dir.id] = p.dir;
      this.commit(this.withTable((t) => ({ ...t, objects: [...t.objects.filter((q) => q.id !== objectId), ...last.map((p) => p.placed), out.placed] }), { ...this.doc, directions }));
      return out.placed.id;
    }
    const total = rest.reduce((s, q) => s + q.weight, 0) || 1;
    const next: Version = { ...v, id: uid("v"), parents: [v.id], by: "blend", t: Date.now(), words: undefined, render: undefined, sources: rest.map((s) => ({ ...s, weight: s.weight / total })) };
    const d = this.doc.directions[o.ref];
    const directions = { ...this.doc.directions, [d.id]: { ...d, versions: [...d.versions, next], current: next.id } };
    if (out.dir) directions[out.dir.id] = out.dir;
    this.commit(this.withTable((t) => ({ ...t, objects: [...t.objects, out.placed] }), { ...this.doc, directions }));
    return out.placed.id;
  }

  private asObject(ref: string, x: number, y: number): { placed: Placed; dir?: Direction } {
    if (!isVersion(ref)) return { placed: { id: uid("o"), kind: "image", ref, x, y, w: defaultWidth(this.aspect(ref)), rot: 0 } };
    const dir: Direction = { id: uid("d"), versions: [this.lib.version(this.doc, ref)!], current: ref };
    return { placed: { id: uid("o"), kind: "direction", ref: dir.id, x, y, w: TILE, rot: 0 }, dir };
  }

  edit(dir: string, change: Words) {
    const d = this.doc.directions[dir];
    const v = this.current(dir);
    if (!d || !v) return;
    const edits: Words = { ...v.edits, ...change, facets: change.facets ? { ...v.edits.facets, ...change.facets } : v.edits.facets };
    this.setDirection({ ...d, versions: d.versions.map((x) => (x.id === v.id ? { ...x, edits } : x)) });
  }

  // Text or a picture that arrived from the writing model for one version.
  attach(version: string, change: Pick<Version, "words"> | Pick<Version, "render">) {
    const d = Object.values(this.doc.directions).find((x) => x.versions.some((v) => v.id === version));
    if (d) this.setDirection({ ...d, versions: d.versions.map((x) => (x.id === version ? { ...x, ...change } : x)) }, false);
  }

  toggleSaved(ref: string) {
    const on = !this.isSaved(ref);
    const v = isVersion(ref) ? this.lib.version(this.doc, ref) : undefined;
    this.signal(on ? "save" : "unsave", [ref], v ? { params: v.params, mix: mainMix(v.mix) } : {});
    this.commit({ ...this.doc, saved: on ? [ref, ...this.doc.saved] : this.doc.saved.filter((x) => x !== ref) });
  }

  // ---- tables -----------------------------------------------------------------

  // A new composition with these objects. The old table keeps them too.
  newTable(ids: string[] = []) {
    const chosen = this.table.objects.filter((o) => ids.includes(o.id));
    const directions = { ...this.doc.directions };
    const objects = chosen.map((o) => {
      if (o.kind !== "direction") return { ...o, id: uid("o") };
      const own = { ...directions[o.ref], id: uid("d") };
      directions[own.id] = own;
      return { ...o, id: uid("o"), ref: own.id };
    });
    const t: Table = { ...emptyTable(), objects };
    this.commit({ ...this.doc, directions, tables: [t, ...this.doc.tables.filter((x) => x.objects.length > 0)], table: t.id });
  }

  openTable(id: string) {
    if (id === this.doc.table) return;
    // Leaving an empty table behind is clutter, not work.
    const tables = this.doc.tables.filter((t) => t.id === id || t.objects.length > 0);
    this.commit({ ...this.doc, tables, table: id });
    this.signal("revisit", this.table.objects.map((o) => this.refOf(o)));
  }

  removeTable(id: string) {
    const tables = this.doc.tables.filter((t) => t.id !== id);
    if (tables.length === 0) tables.push(emptyTable());
    this.commit({ ...this.doc, tables, table: this.doc.table === id ? tables[0].id : this.doc.table });
  }

  // ---- uploads ----------------------------------------------------------------

  private restoreUpload(u: Upload) {
    const thumb = URL.createObjectURL(u.blob);
    this.urls.set(u.id, thumb);
    this.lib.addUnread(u.id, thumb, u.w, u.h, u.video && URL.createObjectURL(u.video));
    if (u.parts) this.lib.parts.set(u.id, u.parts);
    if (u.siglip && u.dino) this.lib.read(u.id, u.siglip, u.dino, u.subject);
  }

  async addUpload(u: Omit<Upload, "id">): Promise<string> {
    const upload: Upload = { ...u, id: uid("u") };
    this.restoreUpload(upload);
    idb.put("uploads", upload.id, upload).catch((err) => console.warn("Upload not saved:", err));
    return upload.id;
  }

  // Run the vision models on an upload (existing pipeline, in the browser).
  async readUpload(id: string): Promise<void> {
    const it = this.lib.get(id);
    if (!it || !this.lib.unread.has(id)) return;
    const blob = await (await fetch(it.thumb)).blob();
    const { siglip, dino, subject, parts } = await embedImage(blob);
    if (parts) this.lib.parts.set(id, parts);
    this.lib.read(id, siglip, dino, subject);
    const saved = await idb.get<Upload>("uploads", id).catch(() => undefined);
    if (saved) await idb.put("uploads", id, { ...saved, siglip, dino, subject, parts });
  }
}

const scaleTreat = (t: Treatment, k: number): Treatment => Object.fromEntries(Object.entries(t).map(([a, b]) => [a, (b ?? 0) * k]));

export const store = new Store();
