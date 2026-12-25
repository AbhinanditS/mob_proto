"use client";

// The dock: one surface at the thumb that becomes whatever the moment needs.
// Nothing selected: start points. One image: what can be done with it. Several:
// how they relate, and Options. Options on show: the next direction. A
// direction: its sliders and versions. Holding something: a bin.

import React, { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { motion } from "motion/react";
import type { Stage } from "../engine/stage";
import { embedText, isTextModelLoaded } from "../embed";
import { wordVector } from "../lexicon";
import { session, type Dial as DialKey } from "../session";
import { rankByText } from "../space";
import { store } from "../store";
import { promptOf, relate, sheetOf, type Material } from "../synth";
import { clamp, isVersion, type Version } from "../types";
import { makePicture } from "../writer";
import { PIECES } from "../apply/pieces";
import { BlendDial, DialGlyph, MixDial, ParamDial, RoleDial } from "./Dial";
import { useAbilities, useDrag, useSession, useSnap, useStore } from "./hooks";
import { Icon, Mark } from "./icons";
import { MorphCard, SPRING } from "./Morph";
import { openStudy, StudyDock, useStudies } from "./Study";

const DIALS: DialKey[] = ["mix", "roles", "blend", "cohesion", "contrast", "expression", "interpretation", "depth", "scale", "light"];

export function openTray(change: Partial<typeof session.state> = {}) {
  session.set({ kind: "tray", sheet: session.state.sheet === "full" ? "full" : "half", focus: null, buds: null, ...change });
}

function discard(ids: string[]) {
  store.remove(ids);
  session.set({ selection: [], focus: null, buds: null, use: null });
}

function moveToNewTable(ids: string[]) {
  store.newTable(ids);
  session.select([]);
}

export function Dock({ stage, onAdd }: { stage: Stage | null; onAdd: () => void }) {
  const s = useSession();
  const st = useStore();
  const list = useStudies();
  const wrap = useRef<HTMLDivElement>(null);
  const objects = s.selection.map((id) => st.object(id)).filter((o) => !!o);
  const one = objects.length === 1 ? objects[0] : undefined;

  // The camera keeps clear of the dock, whatever its height is.
  useEffect(() => {
    const el = wrap.current;
    if (!el || !stage) return;
    const read = () => (stage.dockInset = el.offsetHeight + 24);
    const ro = new ResizeObserver(read);
    ro.observe(el);
    read();
    return () => ro.disconnect();
  }, [stage]);

  // The camera follows the selection out from under a dock that has grown.
  const several = objects.length > 1 ? s.selection.join() : "";
  useEffect(() => {
    if (!several || !stage) return;
    const t = setTimeout(() => stage.keepClear(several.split(",")), 60);
    return () => clearTimeout(t);
  }, [several, stage]);

  const panel = (): { id: string; radius: number; body: React.ReactNode } => {
    if (s.dragging) return { id: "bin", radius: 34, body: <Bin stage={stage} /> };
    const study = list.get(s.study);
    if (study) return { id: "study", radius: 32, body: <StudyDock stage={stage} study={study} /> };
    const open = s.sheet !== "closed" ? s.kind : null;
    if (open === "tray") return { id: "search", radius: 34, body: <Search onAdd={onAdd} /> };
    if (open === "tables") return { id: "tables", radius: 34, body: <NewTable /> };
    if (one?.kind === "direction") {
      if (open === "take") return { id: "taking", radius: 34, body: <TakeBar /> };
      if (open === "detail") return { id: "detail", radius: 34, body: <DetailBar stage={stage} dir={one.ref} /> };
      if (s.buds) return { id: "buds", radius: 34, body: <Buds dir={one.ref} /> };
      return { id: "direction", radius: 32, body: <Direction stage={stage} objectId={one.id} dir={one.ref} /> };
    }
    if (one) return { id: "image", radius: 34, body: <Single stage={stage} id={one.id} refId={one.ref} /> };
    if (several) return { id: "many", radius: 32, body: <Many stage={stage} ids={several.split(",")} /> };
    return { id: "idle", radius: 34, body: <Idle onAdd={onAdd} /> };
  };
  const { id, radius, body } = panel();

  const pull = s.sheet === "closed" && !s.dragging && !s.use && (id === "idle" || id === "direction");
  return (
    <div className="dock" ref={wrap}>
      <MorphCard id={id} radius={radius} className={s.over === "bin" ? "hot" : ""}>
        {pull && <Grabber stage={stage} kind={id === "idle" ? "tray" : "detail"} />}
        {body}
      </MorphCard>
    </div>
  );
}

// Pull the dock up and the sheet comes with it, one to one.
function Grabber({ stage, kind }: { stage: Stage | null; kind: "tray" | "detail" }) {
  const drag = useDrag({
    start: () => {
      session.set({ kind });
      stage?.sheetGrab();
    },
    move: (d) => stage?.sheetDrag(-d.dy),
    end: (d) => {
      if (!d.moved) return stage?.sheetRelease(2600);
      stage?.sheetRelease(-d.vy);
    },
  });
  return <div className="grabber" {...drag} aria-hidden><i /></div>;
}

function Tool({ icon, label, onClick, active }: { icon: React.ReactNode; label: string; onClick: () => void; active?: boolean }) {
  return (
    <button className="tool" onClick={onClick} aria-pressed={active}>
      {icon}
      <span>{label}</span>
    </button>
  );
}

function Idle({ onAdd }: { onAdd: () => void }) {
  return (
    <div className="idle">
      <button className="seg" onClick={() => openTray({ pattern: session.state.pattern === "taste" ? "spiral" : session.state.pattern, near: null, query: null })}>
        <Mark.spiral />Explore
      </button>
      <hr />
      <button className="seg" onClick={onAdd}>Add</button>
      <hr />
      <button className="seg" onClick={() => openTray({ pattern: "taste", near: null, query: null })}>Taste</button>
      <button
        className="round red" aria-label="Search"
        onClick={() => {
          // iOS opens the keyboard only for a focus inside the tap itself.
          flushSync(() => openTray({ pattern: "wall" }));
          document.querySelector<HTMLInputElement>(".search input")?.focus({ preventScroll: true });
        }}
      >
        <Icon.search />
      </button>
    </div>
  );
}

let searchTurn = 0;

function Search({ onAdd }: { onAdd: () => void }) {
  const s = useSession();
  const [text, setText] = useState(s.query?.text ?? "");
  const near = s.near && !isVersion(s.near) ? store.lib.get(s.near) : undefined;
  useEffect(() => setText(s.query?.text ?? ""), [s.query]);

  const run = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const q = text.trim();
    if (!q) return session.set({ query: null });
    (document.activeElement as HTMLElement | null)?.blur();
    const turn = ++searchTurn;
    try {
      let vec = wordVector(q);
      if (!vec) {
        session.set({ status: isTextModelLoaded() ? "Searching" : "Loading text model, 280 MB once" });
        vec = await embedText(q);
      }
      if (turn !== searchTurn) return;
      const pattern = session.state.pattern;
      session.set({ status: null, near: null, query: { text: q, order: rankByText(vec, store.lib.items) }, pattern: pattern === "spiral" ? "spiral" : "wall" });
    } catch (err) {
      console.error("Text search failed:", err);
      if (turn === searchTurn) session.set({ status: "Search did not load" });
    }
  };
  const clear = () => {
    searchTurn++;
    setText("");
    session.set({ query: null, near: null, status: null });
  };
  return (
    <form className="search" onSubmit={run}>
      {near ? <img className="token" src={near.thumb} alt="" /> : null}
      <input
        value={s.status && !text ? "" : text} onChange={(e) => setText(e.target.value)} enterKeyHint="search" autoComplete="off" spellCheck={false}
        placeholder={s.status ?? (near ? "Similar" : "Search")} aria-label="Search images"
      />
      {(text || near) && <button type="button" className="round plain" onClick={clear} aria-label="Clear"><Icon.close /></button>}
      {s.status && text ? <span className="search-status">{s.status}</span> : null}
      {!text && !near && <button type="button" className="round plain" onClick={onAdd} aria-label="Add images or videos"><Icon.plus /></button>}
      <button type="submit" className="round red" aria-label="Search"><Icon.search /></button>
    </form>
  );
}

function Single({ stage, id, refId }: { stage: Stage | null; id: string; refId: string }) {
  const st = useStore();
  const { focus } = useSession();
  return (
    <div className="tools">
      <Tool icon={<Icon.options />} label="Options" onClick={() => openStudy([refId])} />
      <Tool icon={<Icon.similar />} label="Similar" onClick={() => openTray({ near: refId, query: null, pattern: "spiral", selection: [] })} />
      {!focus && <Tool icon={<Icon.expand />} label="Open" onClick={() => stage?.focus(id)} />}
      <Tool icon={<Icon.heart on={st.isSaved(refId)} />} label="Save" active={st.isSaved(refId)} onClick={() => store.toggleSaved(refId)} />
      <Tool icon={<Icon.copy />} label="Copy" onClick={() => session.select(store.duplicate([id]))} />
      <Tool icon={<Icon.bin />} label="Remove" onClick={() => discard([id])} />
    </div>
  );
}

function Face({ stage, id }: { stage: Stage | null; id: string }) {
  const v = isVersion(id) ? store.lib.version(store.doc, id) : undefined;
  const snap = useSnap(stage, v);
  const src = v ? snap : store.lib.get(id)?.thumb;
  return src ? <img src={src} alt="" draggable={false} /> : <span />;
}

// How several things relate: their distance on the line is how unlike the
// model finds them; the words say in what way.
function Many({ stage, ids }: { stage: Stage | null; ids: string[] }) {
  const st = useStore();
  // This panel is still on screen while it leaves; its objects may be gone.
  const refs = ids.flatMap((id) => st.object(id) ?? []).map((o) => st.refOf(o));
  const materials = refs.map((r) => st.lib.material(st.doc, r));
  const known = materials.filter((m): m is Material => !!m);
  const rel = refs.length === 2 && known.length === 2 ? relate(known[0], known[1], st.lib.pairs) : null;
  const spots = rel ? [0.5 - (0.06 + 0.4 * (1 - rel.similarity)), 0.5 + (0.06 + 0.4 * (1 - rel.similarity))] : line(known);
  const unread = refs.some((r) => st.lib.unread.has(r));
  return (
    <div className="many">
      <div className="relation">
        <div className="relation-line">
          <i style={{ left: `${Math.min(...spots) * 100}%`, right: `${100 - Math.max(...spots) * 100}%` }} />
          {refs.map((r, k) => (
            <motion.div key={ids[k]} className="face" initial={{ left: "50%", scale: 0.6 }} animate={{ left: `${(spots[k] ?? 0.5) * 100}%`, scale: 1 }} transition={SPRING}>
              <Face stage={stage} id={r} />
            </motion.div>
          ))}
        </div>
        {rel && !unread && (
          <div className="relation-words">
            <span>{rel.a.map((w) => <b key={w}>{w}</b>)}</span>
            <em>{rel.shared.map((w) => <b key={w}>{w}</b>)}</em>
            <span>{rel.b.map((w) => <b key={w}>{w}</b>)}</span>
          </div>
        )}
        {unread && <div className="relation-words"><em><b>Reading</b></em></div>}
      </div>
      <div className="row">
        <button className="round" onClick={() => session.select(store.duplicate(ids))} aria-label="Copy"><Icon.copy /></button>
        <button className="round" onClick={() => moveToNewTable(ids)} aria-label="New table with these"><Icon.table /></button>
        <button className="round" onClick={() => discard(ids)} aria-label="Remove"><Icon.bin /></button>
        <button className="go" disabled={new Set(refs).size < 2} onClick={() => openStudy(refs)}>Options</button>
      </div>
    </div>
  );
}

// Three or more: places on one line from the main axis of their likeness.
function line(m: Material[]): number[] {
  const n = m.length;
  const S = m.map((a) => m.map((b) => (a.fused && b.fused ? a.fused.reduce((s, x, i) => s + x * b.fused![i], 0) : 0)));
  const mean = S.map((r) => r.reduce((a, b) => a + b, 0) / n);
  const all = mean.reduce((a, b) => a + b, 0) / n;
  let v = m.map((_, i) => Math.sin(i * 2.1 + 1));
  for (let k = 0; k < 40; k++) {
    const w = v.map((_, i) => v.reduce((s, x, j) => s + (S[i][j] - mean[i] - mean[j] + all) * x, 0));
    const len = Math.hypot(...w) || 1;
    v = w.map((x) => x / len);
  }
  const lo = Math.min(...v);
  const hi = Math.max(...v);
  // Half position, half rank, so near twins can still be told apart.
  const rank = v.map((x) => v.filter((y) => y < x).length / Math.max(1, n - 1));
  return v.map((x, i) => 0.06 + 0.88 * (0.5 * ((x - lo) / Math.max(1e-6, hi - lo)) + 0.5 * rank[i]));
}

function Direction({ stage, objectId, dir }: { stage: Stage | null; objectId: string; dir: string }) {
  const s = useSession();
  const st = useStore();
  const d = st.direction(dir);
  const v = st.current(dir);
  if (!d || !v) return null;
  const saved = st.isSaved(d.current);
  const one = v.sources.length < 2;
  const dial = one && (s.dial === "mix" || s.dial === "roles" || s.dial === "blend") ? "cohesion" : s.dial;
  return (
    <div className="direction">
      <div className="history">
        <Filmstrip stage={stage} dir={dir} versions={d.versions.filter((x) => !x.rejected)} current={d.current} />
        <button className="round plain" onClick={() => store.toggleSaved(d.current)} aria-label="Save" aria-pressed={saved}><Icon.heart on={saved} /></button>
        {!s.use && <button className="round plain" onClick={() => session.set({ kind: "detail", sheet: "half" })} aria-label="Text of this direction"><Icon.text /></button>}
        {!s.use && <button className="round plain" onClick={() => discard([objectId])} aria-label="Remove"><Icon.bin /></button>}
      </div>
      {dial === "mix" ? <MixDial key={dir} stage={stage} dir={dir} version={v} />
        : dial === "roles" ? <RoleDial stage={stage} dir={dir} version={v} />
        : dial === "blend" ? <BlendDial stage={stage} dir={dir} version={v} />
        : <ParamDial dir={dir} k={dial} value={v.params[dial]} />}
      <div className="dials" role="tablist">
        {DIALS.filter((k) => !one || !["mix", "roles", "blend"].includes(k)).map((k) => (
          <button key={k} role="tab" aria-selected={dial === k} aria-label={k} onClick={() => session.set({ dial: k })}>
            {dial === k && <motion.i layoutId="dial-on" transition={SPRING} />}
            <DialGlyph k={k} version={v} />
          </button>
        ))}
      </div>
      {s.use ? (
        <div className="row">
          <TitleField dir={dir} />
          <button className="go black" onClick={() => session.set({ kind: "take", sheet: "half" })}><Icon.take />Take</button>
        </div>
      ) : (
        <div className="row">
          <button
            className="go wide"
            onClick={() => {
              store.vary(dir);
              session.set({ buds: objectId });
              requestAnimationFrame(() => stage?.reveal([objectId]));
            }}
          >
            <Icon.vary />Vary
          </button>
          <button className="go wide black" onClick={() => session.set({ use: objectId, piece: PIECES[0].key })}><Icon.use />Use</button>
        </div>
      )}
    </div>
  );
}

// The words on the pieces: the name of the direction, or the person's own.
function TitleField({ dir }: { dir: string }) {
  const st = useStore();
  const v = st.current(dir)!;
  const own = st.direction(dir)?.title ?? "";
  const [text, setText] = useState(own);
  useEffect(() => setText(own), [own]);
  useEffect(() => {
    const t = setTimeout(() => store.setTitle(dir, text.trim()), 260);
    return () => clearTimeout(t);
  }, [text, dir]);
  return (
    <input
      className="title-field" value={text} maxLength={48} placeholder={sheetOf(st.lib.reading(st.doc, v), v).name} aria-label="Title on the pieces" enterKeyHint="done" spellCheck={false}
      onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
    />
  );
}

function TakeBar() {
  return (
    <button className="seg wide" onClick={() => session.set({ sheet: "closed" })}><Icon.back />Back</button>
  );
}

// Every version, oldest first. Slide along it and the tile morphs through
// them; let go to stay.
function Filmstrip({ stage, dir, versions, current }: { stage: Stage | null; dir: string; versions: Version[]; current: string }) {
  const s = useSession();
  const el = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(200);
  useEffect(() => {
    if (!el.current) return;
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(el.current);
    return () => ro.disconnect();
  }, []);
  const size = 34;
  const n = versions.length;
  const step = n > 1 ? Math.min(size + 5, (width - size) / (n - 1)) : 0;
  const pick = (x: number) => versions[Math.round(clamp((x - el.current!.getBoundingClientRect().left - size / 2) / Math.max(1, step), 0, n - 1))];
  const drag = useDrag({
    start: (d) => session.set({ peek: { dir, version: pick(d.x).id } }),
    move: (d) => {
      const v = pick(d.x);
      if (session.state.peek?.version !== v.id) session.set({ peek: { dir, version: v.id } });
    },
    end: (d) => {
      const v = pick(d.x);
      store.choose(dir, v.id, "revisit");
      session.set({ peek: null });
    },
  });
  const on = s.peek?.dir === dir ? s.peek.version : current;
  const at = versions.findIndex((v) => v.id === on);
  return (
    <div className="film" ref={el} {...drag} role="listbox" aria-label="Versions">
      {versions.map((v, i) => {
        const near = s.peek ? Math.exp(-((((i - at) * Math.max(step, 6)) / 26) ** 2)) : 0;
        return (
          <motion.div
            key={v.id} className="frame" role="option" aria-selected={v.id === on} data-on={v.id === on || undefined}
            initial={{ x: i * step, scale: 0.4, opacity: 0 }} animate={{ x: i * step, y: -9 * near, scale: 1 + 0.28 * near, opacity: 1 }} transition={SPRING}
            style={{ zIndex: v.id === on ? 99 : i }}
          >
            <Thumb stage={stage} version={v} />
          </motion.div>
        );
      })}
    </div>
  );
}

const Thumb = React.memo(function Thumb({ stage, version }: { stage: Stage | null; version: Version }) {
  const src = useSnap(stage, version);
  return src ? <img src={src} alt="" draggable={false} /> : null;
});

function Buds({ dir }: { dir: string }) {
  return (
    <div className="row pad">
      <button className="round" onClick={() => store.vary(dir)} aria-label="Six more"><Icon.again /></button>
      <button className="round dark" onClick={() => session.set({ buds: null })} aria-label="Done"><Icon.check /></button>
    </div>
  );
}

function Bin({ stage }: { stage: Stage | null }) {
  return (
    <div className="bin" ref={(el) => void (stage && (stage.hooks.bin = el))}>
      <Icon.bin />
    </div>
  );
}

function NewTable() {
  return (
    <button
      className="seg wide"
      onClick={() => {
        store.newTable();
        session.set({ sheet: "half", kind: "tray", selection: [], pattern: "spiral", near: null, query: null });
      }}
    >
      <Icon.plus />New table
    </button>
  );
}

function DetailBar({ stage, dir }: { stage: Stage | null; dir: string }) {
  const st = useStore();
  const can = useAbilities();
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const v = st.current(dir);
  if (!v) return null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(promptOf(st.lib.reading(st.doc, v), v));
      setDone(true);
      setTimeout(() => setDone(false), 1400);
    } catch {
      session.set({ status: "Copy is blocked here" });
    }
  };
  const picture = async () => {
    if (!stage || busy) return;
    setBusy(true);
    try {
      const blob = await makePicture(v, (x, size) => stage.specimens.snapshot(x, size));
      const bitmap = await createImageBitmap(blob);
      const id = await store.addUpload({ blob, w: bitmap.width, h: bitmap.height });
      bitmap.close();
      store.attach(v.id, { render: id });
      const spot = stage.freeSpot(150, 1);
      store.place(id, spot.x, spot.y);
      session.set({ sheet: "closed" });
      setTimeout(() => stage.frameAll(), 60);
      store.readUpload(id).catch((err) => console.warn("Not read by the vision models:", err));
    } catch (err) {
      session.set({ status: err instanceof Error ? err.message : "No picture" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="row pad">
      <button className="go black" onClick={copy}>{done ? <Icon.check /> : <Icon.copy />}{done ? "Copied" : "Copy prompt"}</button>
      {can.picture && <button className={`go${busy ? " busy" : ""}`} onClick={picture} disabled={busy}><Icon.picture />Picture</button>}
    </div>
  );
}
