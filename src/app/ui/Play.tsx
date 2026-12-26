"use client";

// Ways to converge on a taste by playing. Field and Detail are drawn on the
// stage's canvas; this file holds what goes over it and what is in the dock.

import React, { useEffect, useRef, useSyncExternalStore } from "react";
import { motion } from "motion/react";
import type { Stage } from "../engine/stage";
import { QUALITIES } from "../measure";
import { MODES, OPEN, play, type Fader, type Mode } from "../play/state";
import { session } from "../session";
import { store } from "../store";
import { clamp, isVersion } from "../types";
import { breeding } from "../play/breed";
import { Breed, BreedDock } from "./Breed";
import { useDrag } from "./hooks";
import { Icon } from "./icons";
import { MorphText, SPRING } from "./Morph";

const zero = () => 0;
export function usePlay() {
  useSyncExternalStore(play.subscribe, play.snapshot, zero);
  return play;
}

// With images, play starts from them. Without, it goes on where it was.
export function openPlay(refs: string[], mode: Mode = "field") {
  const images = refs.flatMap((r) => (isVersion(r) ? store.lib.images(store.doc, r) : [r]));
  if (images.length) play.start(images);
  session.set({ play: mode, sheet: "closed", focus: null, buds: null, use: null, selection: [] });
}

// Back to the table. What was liked comes along.
export function closePlay(stage: Stage | null) {
  session.set({ play: null });
  const here = new Set(store.table.objects.map((o) => o.ref));
  const fresh = [...play.likes.keys()].filter((r) => !here.has(r));
  if (!stage || fresh.length === 0) return;
  const placed = fresh.map((r) => {
    const spot = stage.freeSpot(150, store.aspect(r));
    return store.place(r, spot.x, spot.y);
  });
  session.select(placed.length > 1 ? placed : []);
  setTimeout(() => stage.frameAll(), 60);
}

export function PlayView({ stage, mode }: { stage: Stage; mode: Mode }) {
  const wide = window.innerWidth >= 900;
  return (
    <>
      <div className="play-top" style={{ top: stage.safeTop + 12 }} role="tablist" aria-label="Ways to play">
        {MODES.map((m) => (
          <button key={m.key} role="tab" aria-selected={mode === m.key} onClick={() => session.set({ play: m.key })}>
            {mode === m.key && <motion.i layoutId="play-on" transition={SPRING} />}
            <span>{m.name}</span>
          </button>
        ))}
      </div>
      {mode === "breed" && <Breed stage={stage} />}
      <Hint mode={mode} inset={wide && mode === "field" ? 124 : mode === "field" ? 226 : 150} />
    </>
  );
}

// One line until the first move.
function Hint({ mode, inset }: { mode: Mode; inset: number }) {
  const p = usePlay();
  const b = breeding;
  useSyncExternalStore(b.subscribe, b.snapshot, zero);
  const done = mode === "breed" ? b.picks.length > 0 || b.litters.length > 1 : mode === "field" ? p.likes.size + p.drops.size > 0 || p.set.some(Boolean) : p.details.length > 0;
  return <p className="play-hint" data-off={done || undefined} style={{ bottom: inset + 14 }}>{mode === "field" ? "Hold what you like. Throw out what you don't." : mode === "detail" ? "Point at a part you like." : "Pick one or more, then breed."}</p>;
}

export function PlayDock({ mode }: { mode: Mode }) {
  if (mode === "field") return <FieldDock />;
  if (mode === "detail") return <DetailDock />;
  return <BreedDock />;
}

function FieldDock() {
  const p = usePlay();
  const traits = p.traits(3);
  return (
    <div className="play-dock">
      <div className="play-line">
        <p>{traits.length ? <MorphText text={cap(traits.join(", "))} /> : p.likes.size === 0 ? "Pick three to see what they share" : p.likes.size < 3 ? `${3 - p.likes.size} more to see what they share` : "They share no single word"}</p>
        <button className="round plain" aria-label="Start again" disabled={p.empty} onClick={() => p.clear()}><Icon.again /></button>
      </div>
      <div className="faders">
        {QUALITIES.map((q, i) => <FaderRow key={q.key} q={i} a={q.a} b={q.b} />)}
      </div>
    </div>
  );
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// The bar is the range someone wants. Images they like set it: agreement makes
// it short. A hand can move it or pull its ends.
function FaderRow({ q, a, b }: { q: number; a: string; b: string }) {
  const p = usePlay();
  const el = useRef<HTMLDivElement>(null);
  const grab = useRef<{ kind: "move" | "lo" | "hi"; from: Fader } | null>(null);
  const f = p.fader(q);
  const own = !!p.set[q];
  const put = (next: Fader | null) => {
    p.set = p.set.map((x, i) => (i === q ? next : x));
    p.emit();
  };
  const at = (x: number) => {
    const r = el.current!.getBoundingClientRect();
    return clamp((x - r.left) / r.width);
  };
  const drag = useDrag({
    start: (d) => {
      const x = at(d.x);
      const w = el.current!.getBoundingClientRect().width;
      const near = 15 / w;
      if (f.half >= (own ? 0.499 : 0.3)) {
        const from = { at: clamp(x, 0.17, 0.83), half: 0.17 };
        put(from);
        grab.current = { kind: "move", from };
      } else if (Math.abs(x - (f.at + f.half)) < near) grab.current = { kind: "hi", from: f };
      else if (Math.abs(x - (f.at - f.half)) < near) grab.current = { kind: "lo", from: f };
      else {
        const from = Math.abs(x - f.at) < f.half ? f : { at: clamp(x, f.half, 1 - f.half), half: f.half };
        if (from !== f) put(from);
        grab.current = { kind: "move", from };
      }
    },
    move: (d) => {
      const g = grab.current;
      if (!g || !d.moved) return;
      const dx = d.dx / el.current!.getBoundingClientRect().width;
      const { at: c, half: h } = g.from;
      if (g.kind === "move") put({ at: clamp(c + dx, h, 1 - h), half: h });
      else {
        const lo = g.kind === "lo" ? clamp(c - h + dx, 0, c + h - 0.1) : c - h;
        const hi = g.kind === "hi" ? clamp(c + h + dx, c - h + 0.1, 1) : c + h;
        put(hi - lo > 0.97 ? OPEN : { at: (lo + hi) / 2, half: (hi - lo) / 2 });
      }
    },
    end: () => void (grab.current = null),
  });
  return (
    <div
      className="fader" ref={el} {...drag} data-own={own || undefined} data-open={f.half >= 0.499 || undefined} onDoubleClick={() => put(null)}
      role="slider" tabIndex={0} aria-label={`${a} to ${b}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(f.at * 100)}
      onKeyDown={(e) => {
        const d = e.key === "ArrowRight" ? 0.05 : e.key === "ArrowLeft" ? -0.05 : 0;
        if (!d) return;
        const h = Math.min(f.half, 0.17);
        put({ at: clamp(f.at + d, h, 1 - h), half: h });
      }}
    >
      <motion.i animate={{ left: `${(f.at - f.half) * 100}%`, width: `${f.half * 200}%` }} transition={grab.current ? { duration: 0 } : SPRING} />
      {[...p.likes.keys()].map((r) => <b key={r} style={{ left: `${4 + p.placeOf(r)[q] * 92}%` }} />)}
      <span>{a}</span>
      <span>{b}</span>
    </div>
  );
}

function DetailDock() {
  const p = usePlay();
  const el = useRef<HTMLDivElement>(null);
  const set = (x: number) => {
    const r = el.current!.getBoundingClientRect();
    p.close = clamp((x - r.left - 26) / (r.width - 52));
    p.emit();
  };
  const drag = useDrag({ start: (d) => set(d.x), move: (d) => set(d.x) });
  return (
    <div className="play-dock">
      <div className="play-line">
        {p.details.length === 0 ? <p>The same thing lights up everywhere</p> : (
          <div className="crops">
            {p.details.map((d, i) => (
              <motion.button key={`${d.ref}${d.x}${d.y}`} layout initial={{ scale: 0 }} animate={{ scale: 1 }} transition={SPRING} aria-label="Remove this detail" onClick={() => { p.details = p.details.filter((_, k) => k !== i); p.emit(); }}>
                <Crop id={d.ref} x={d.x} y={d.y} />
              </motion.button>
            ))}
          </div>
        )}
        {p.details.length > 0 && <button className="round plain" aria-label="Breed with these details" onClick={() => session.set({ play: "breed" })}><Icon.vary /></button>}
        <button className="round plain" aria-label="Start again" disabled={!p.details.length} onClick={() => { p.details = []; p.emit(); }}><Icon.again /></button>
      </div>
      <div className={`dial${p.details.length ? "" : " off"}`} ref={el} {...drag} role="slider" tabIndex={0} aria-label="How close" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p.close * 100)}
        onKeyDown={(e) => {
          const d = e.key === "ArrowRight" ? 0.06 : e.key === "ArrowLeft" ? -0.06 : 0;
          if (d) { p.close = clamp(p.close + d); p.emit(); }
        }}
      >
        <div className="dial-fill" style={{ width: `calc(${p.close * 100}% + ${56 - p.close * 56}px)` }}><i /></div>
        <span className="dial-name">Closer</span>
      </div>
    </div>
  );
}

// A round piece of an image around one point.
export function Crop({ id, x, y }: { id: string; x: number; y: number }) {
  const it = store.lib.get(id);
  if (!it) return null;
  const a = store.aspect(id);
  const zoom = 3.4;
  const w = zoom * (a >= 1 ? a : 1);
  const h = w / a;
  return <span className="crop" style={{ backgroundImage: `url("${it.thumb}")`, backgroundSize: `${w * 100}% ${h * 100}%`, backgroundPosition: `${pos(x, w)}% ${pos(y, h)}%` }} />;
}
// CSS counts from the free space, not from the image.
const pos = (v: number, size: number) => clamp((v * size - 0.5) / (size - 1)) * 100;

export function useKeys(fn: (e: KeyboardEvent) => void) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    const on = (e: KeyboardEvent) => ref.current(e);
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);
}
