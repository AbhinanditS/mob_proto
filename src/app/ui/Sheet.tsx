"use client";

// What is on the sheet above the canvas. The tray's images are drawn by the
// stage; this layer holds its header and the few labels. The text of a
// direction and the list of tables are plain elements.

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import { colourName, hex } from "../colour";
import type { PatternKey } from "../engine/patterns";
import type { Stage } from "../engine/stage";
import { TERMS } from "../lexicon";
import { session } from "../session";
import { rankByCluster } from "../space";
import { store } from "../store";
import { facetTitle, references, sheetOf } from "../synth";
import { FACETS, isVersion, type Table, type Version } from "../types";
import { observeTaste } from "../writer";
import { artFile, give, pieceFiles, textOf } from "../take";
import { PIECES } from "../apply/pieces";
import { useAbilities, useDrag, useSession, useSnap, useStore } from "./hooks";
import { Mark } from "./icons";
import { SPRING } from "./Morph";

const PATTERNS: PatternKey[] = ["spiral", "wall", "cloud", "colour", "taste", "saved"];

export function Sheet({ stage }: { stage: Stage | null }) {
  const s = useSession();
  const drag = useDrag({
    start: () => stage?.sheetGrab(),
    move: (d) => stage?.sheetDrag(-d.dy),
    end: (d) => stage?.sheetRelease(-d.vy),
  });
  const open = s.sheet !== "closed" && s.kind === "tray";
  return (
    <>
    <div className={`sheet${s.sheet === "full" ? " full" : ""}${s.kind === "take" ? " solid" : ""}`} ref={(el) => void (stage && (stage.hooks.sheet = el))}>
      <div className="sheet-top" {...drag}><i /></div>
      {s.kind === "tray" && (
        <>
          <Patterns />
          {s.pattern === "saved" && store.doc.saved.length === 0 && <p className="hint">Nothing saved yet</p>}
        </>
      )}
      {s.kind === "detail" && <Detail stage={stage} />}
      {s.kind === "tables" && <Tables stage={stage} />}
      {s.kind === "take" && <Take stage={stage} />}
    </div>
    {open && s.pattern === "cloud" && <CloudLabels stage={stage} />}
    {open && s.pattern === "taste" && <TasteLayer stage={stage} />}
    </>
  );
}

function Patterns() {
  const s = useSession();
  return (
    <div className="patterns" role="tablist" aria-label="Arrangement">
      {PATTERNS.map((p) => {
        const Draw = Mark[p];
        return (
          <button key={p} role="tab" aria-selected={s.pattern === p} aria-label={p} onClick={() => session.set({ pattern: p })}>
            <Draw />
            {s.pattern === p && <motion.i layoutId="pattern-on" transition={SPRING} />}
          </button>
        );
      })}
    </div>
  );
}

// The names the clusters got from the text model, in place in the cloud. A tap
// opens that part of the board.
function CloudLabels({ stage }: { stage: Stage | null }) {
  const st = useStore();
  return (
    <div className="labels">
      {st.lib.clusters.map((c, i) =>
        c.level === 1 ? (
          <button
            key={i} ref={stage?.mark(`c${i}`)}
            onClick={() => session.set({ pattern: "wall", near: null, query: { text: c.label, order: rankByCluster(i, st.lib.items) } })}
          >
            {c.label}
          </button>
        ) : null
      )}
    </div>
  );
}

// Words in the taste field. Their distance from the middle is their strength;
// dragging one corrects it.
function TasteLayer({ stage }: { stage: Stage | null }) {
  const st = useStore();
  const can = useAbilities();
  const taste = st.taste;
  const [line, setLine] = useState("");
  const signals = st.log.length;
  useEffect(() => {
    if (!can.write || taste.evidence < 6) return;
    let live = true;
    observeTaste().then((l) => live && setLine(l)).catch(() => {});
    return () => void (live = false);
    // Once per visit is enough.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [can.write]);
  const words = useMemo(() => {
    const liked = taste.words.filter((w) => w.score > 0).slice(0, 6);
    const not = taste.words.filter((w) => w.score < 0).slice(0, 2);
    return [...liked, ...not];
  }, [taste]);
  return (
    <div className="labels taste">
      {taste.evidence === 0 && <p className="hint">Fills in as you play</p>}
      {words.map((w, k) => (
        <TasteWord key={TERMS[w.i].label} stage={stage} label={TERMS[w.i].label} score={w.score} angle={k * 2.39996 - 1.2} />
      ))}
      <div className="taste-foot">
        {line && <span className="line">{line}</span>}
        {taste.contradictions.map((c) => (
          <span key={c.a} className="both"><b style={{ flexGrow: 1 - c.balance }}>{c.a}</b><i /><b style={{ flexGrow: c.balance }}>{c.b}</b></span>
        ))}
        {taste.proposal && signals > 5 && (
          <button className="try" onClick={() => tryPair(taste.proposal!)}>
            {taste.proposal.map((id) => <img key={id} src={st.lib.get(id)?.thumb} alt="" />)}
            Try
          </button>
        )}
      </div>
    </div>
  );
}

// Two liked images that were never together, put side by side on a new table.
function tryPair([a, b]: [string, string]) {
  store.newTable();
  const x = store.place(a, -86, 0);
  const y = store.place(b, 86, 0);
  store.settle(new Map([[y, {}]]), [[x, y]]);
  session.set({ sheet: "closed", selection: [x, y], pattern: "spiral" });
}

function TasteWord({ stage, label, score, angle }: { stage: Stage | null; label: string; score: number; angle: number }) {
  const [off, setOff] = useState<{ x: number; y: number } | null>(null);
  const radius = score >= 0 ? 0.92 - 0.72 * score : 1;
  const drag = useDrag({
    move: (d) => setOff({ x: d.dx, y: d.dy }),
    end: (d) => {
      setOff(null);
      // Movement along the line to the middle.
      stage?.correct(d.dx * Math.cos(angle) + d.dy * Math.sin(angle), [], label);
    },
  });
  return (
    <div className="word" ref={stage?.mark(`w${label}`)} data-angle={angle} data-radius={radius}>
      <motion.button {...drag} animate={off ? { x: off.x, y: off.y, scale: 1.06 } : { x: 0, y: 0, scale: 1 }} transition={off ? { duration: 0 } : SPRING} className={score < 0 ? "not" : ""}>
        {label}
      </motion.button>
    </div>
  );
}

function Picture({ stage, id, onClick }: { stage: Stage | null; id: string; onClick?: () => void }) {
  const v = isVersion(id) ? store.lib.version(store.doc, id) : undefined;
  const snap = useSnap(stage, v);
  const src = v ? snap : store.lib.get(id)?.thumb;
  return <button className="pic" onClick={onClick} aria-label="Put on the table">{src && <img src={src} alt="" draggable={false} />}</button>;
}

// The text of a direction. Every line can be typed over; a changed line stays
// as written when sliders move.
function Detail({ stage }: { stage: Stage | null }) {
  const s = useSession();
  const st = useStore();
  const o = s.selection.length === 1 ? st.object(s.selection[0]) : undefined;
  const v = o?.kind === "direction" ? st.current(o.ref) : undefined;
  if (!o || !v) return null;
  return <DetailBody key={o.ref} stage={stage} dir={o.ref} v={v} />;
}

function DetailBody({ stage, dir, v }: { stage: Stage | null; dir: string; v: Version }) {
  const st = useStore();
  const reading = st.lib.reading(st.doc, v);
  const text = sheetOf(reading, v);
  const near = useMemo(
    () => references(reading, st.lib.items.slice(0, st.lib.boardSize), st.lib.wordsOf, new Set(st.lib.images(st.doc, v.id)), 8),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [reading]
  );
  const put = (id: string) => {
    const spot = stage?.freeSpot(150, st.aspect(id)) ?? { x: 0, y: 0 };
    store.place(id, spot.x, spot.y);
  };
  return (
    <div className="detail">
      <Line value={text.name} onKeep={(x) => store.edit(dir, { name: x })} className="title" label="Name" />
      <Line value={text.description} onKeep={(x) => store.edit(dir, { description: x })} className="sub" label="Description" />
      <div className="palette">
        {reading.palette.map((p) => (
          <button key={hex(p.lab)} style={{ background: hex(p.lab), flexGrow: 0.4 + p.share }} aria-label={`${colourName(p.lab)} ${hex(p.lab)}`} onClick={() => navigator.clipboard?.writeText(hex(p.lab)).catch(() => {})} />
        ))}
      </div>
      <dl>
        {FACETS.map((f) => (
          <div key={f}>
            <dt>{facetTitle(f)}</dt>
            <dd><Line value={text.facets[f]} onKeep={(x) => store.edit(dir, { facets: { [f]: x } })} label={facetTitle(f)} kept={v.edits.facets?.[f] !== undefined} /></dd>
          </div>
        ))}
        {reading.tension && v.params.contrast > 0.35 && (
          <div><dt>Tension</dt><dd className="fixed">{reading.tension[0]} <i>/</i> {reading.tension[1]}</dd></div>
        )}
        <div>
          <dt>Avoid</dt>
          <dd><Line value={text.avoid} onKeep={(x) => store.edit(dir, { avoid: x })} label="Avoid" kept={v.edits.avoid !== undefined} /></dd>
        </div>
      </dl>
      <div className="pics">
        <span>{v.sources.map((q) => <Picture key={q.ref} stage={stage} id={q.ref} onClick={() => !isVersion(q.ref) && put(q.ref)} />)}</span>
        <hr />
        <span>{near.map((id) => <Picture key={id} stage={stage} id={id} onClick={() => put(id)} />)}</span>
      </div>
    </div>
  );
}

function Line({ value, onKeep, className, label, kept }: { value: string; onKeep: (x: string) => void; className?: string; label: string; kept?: boolean }) {
  const el = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(value);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) setText(value);
  }, [value, open]);
  const props = {
    value: text, "aria-label": label, className: `line-input ${className ?? ""}${kept ? " kept" : ""}`, spellCheck: false,
    onFocus: () => setOpen(true),
    onBlur: () => {
      setOpen(false);
      if (text !== value) onKeep(text);
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
      if (e.key === "Enter") {
        e.preventDefault();
        e.currentTarget.blur();
      }
      e.stopPropagation();
    },
  };
  // Grow with the text where the browser has no field-sizing.
  useLayoutEffect(() => {
    const t = el.current;
    if (!t || CSS.supports("field-sizing", "content")) return;
    t.style.height = "0";
    t.style.height = `${t.scrollHeight}px`;
  }, [text]);
  return <textarea ref={el} rows={1} {...props} onChange={(e) => setText(e.target.value)} />;
}

// Everything that can be taken away, one tap each.
function Take({ stage }: { stage: Stage | null }) {
  const s = useSession();
  const st = useStore();
  const [done, setDone] = useState("");
  const [busy, setBusy] = useState("");
  const o = s.selection.length === 1 ? st.object(s.selection[0]) : undefined;
  if (!stage || o?.kind !== "direction") return null;
  const dir = o.ref;
  const run = async (key: string, fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(key);
    try {
      // Let the label change before the work takes the thread. Copying is
      // instant and must stay inside the tap.
      if (["piece", "all", "tile", "subject", "matter"].includes(key)) await new Promise((r) => setTimeout(r, 50));
      await fn();
      setDone(key);
      setTimeout(() => setDone(""), 1500);
      const v = store.current(dir)!;
      store.signal("save", v.sources.map((q) => q.ref), { params: v.params });
    } catch (err) {
      console.error(err);
      session.set({ status: err instanceof Error ? err.message : "Not saved" });
    } finally {
      setBusy("");
    }
  };
  const copy = (kind: "css" | "tailwind" | "json" | "prompt") => run(kind, () => navigator.clipboard.writeText(textOf(dir, kind)));
  const piece = PIECES.find((p) => p.key === s.piece) ?? PIECES[0];
  const rows: [string, string, string, () => void][] = [
    ["piece", piece.name, "PNG", () => run("piece", async () => give(await pieceFiles(stage, dir, [piece.key])))],
    ["all", "All pieces", `${PIECES.length} PNG`, () => run("all", async () => give(await pieceFiles(stage, dir, PIECES.map((p) => p.key))))],
    ["tile", "Artwork", "2048 px", () => run("tile", async () => give([await artFile(stage, dir, "tile")]))],
    ["subject", "Cut-out", "No ground", () => run("subject", async () => give([await artFile(stage, dir, "subject")]))],
    ["matter", "Material", "2048 px", () => run("matter", async () => give([await artFile(stage, dir, "matter")]))],
    ["css", "CSS variables", "Copy", () => copy("css")],
    ["tailwind", "Tailwind theme", "Copy", () => copy("tailwind")],
    ["json", "Tokens", "Copy JSON", () => copy("json")],
    ["prompt", "Prompt", "Copy", () => copy("prompt")],
  ];
  return (
    <div className="take">
      {rows.map(([key, name, note, fn]) => (
        <button key={key} onClick={fn} data-busy={busy === key || undefined}>
          {name}<span>{done === key ? "Done" : busy === key ? "Making" : note}</span>
        </button>
      ))}
    </div>
  );
}

function Tables({ stage }: { stage: Stage | null }) {
  const st = useStore();
  const open = (id: string) => {
    store.openTable(id);
    session.set({ sheet: "closed", selection: [], focus: null, buds: null });
  };
  return (
    <div className="tables">
      {st.doc.tables.map((t) => (
        <button key={t.id} className={`mini${t.id === st.doc.table ? " on" : ""}`} onClick={() => open(t.id)} aria-label={`Table with ${t.objects.length} objects`}>
          <MiniTable stage={stage} table={t} />
        </button>
      ))}
    </div>
  );
}

function MiniTable({ stage, table }: { stage: Stage | null; table: Table }) {
  const st = useStore();
  const list = table.objects.map((o) => {
    const v = o.kind === "direction" ? st.current(o.ref) : undefined;
    const a = o.kind === "image" ? st.aspect(o.ref) : 1;
    return { o, id: v ? v.id : o.ref, h: o.w / a };
  });
  if (list.length === 0) return null;
  const l = Math.min(...list.map((q) => q.o.x - q.o.w / 2));
  const r = Math.max(...list.map((q) => q.o.x + q.o.w / 2));
  const t = Math.min(...list.map((q) => q.o.y - q.h / 2));
  const b = Math.max(...list.map((q) => q.o.y + q.h / 2));
  const k = 100 / Math.max(r - l, b - t, 260);
  return (
    <>
      {list.map(({ o, id, h }) => (
        <MiniObject key={o.id} stage={stage} id={id} style={{ left: `${50 + (o.x - o.w / 2 - (l + r) / 2) * k * 0.82}%`, top: `${50 + (o.y - h / 2 - (t + b) / 2) * k * 0.82}%`, width: `${o.w * k * 0.82}%`, height: `${h * k * 0.82}%`, transform: `rotate(${o.rot}rad)` }} />
      ))}
    </>
  );
}

function MiniObject({ stage, id, style }: { stage: Stage | null; id: string; style: React.CSSProperties }) {
  const v = isVersion(id) ? store.lib.version(store.doc, id) : undefined;
  const snap = useSnap(stage, v);
  const src = v ? snap : store.lib.get(id)?.thumb;
  return src ? <img src={src} alt="" style={style} draggable={false} /> : null;
}
