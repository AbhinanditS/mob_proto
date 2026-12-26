"use client";

// Ways to converge on a taste by playing. Field and Detail are drawn on the
// stage's canvas; this file holds what goes over it and what is in the dock.

import React, { useRef, useSyncExternalStore } from "react";
import { motion } from "motion/react";
import type { Stage } from "../engine/stage";
import { QUALITIES } from "../measure";
import { MODES, OPEN, play, type Fader, type Mode } from "../play/state";
import { session } from "../session";
import { store } from "../store";
import { clamp, isVersion } from "../types";
import motifs from "@/data/motifs.json";
import { breeding } from "../play/breed";
import { drawSheet } from "../play/sheet";
import type { Wall } from "../play/wall";
import { give } from "../take";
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
      <Hint key={mode} mode={mode} inset={mode === "breed" ? 150 : wide ? (mode === "field" ? 124 : 96) : mode === "field" ? 226 : 212} />
    </>
  );
}

// One line until the first move, and in Detail one more until the first answer.
function Hint({ mode, inset }: { mode: Mode; inset: number }) {
  const p = usePlay();
  const b = breeding;
  useSyncExternalStore(b.subscribe, b.snapshot, zero);
  const answered = p.parts.length > 1 || p.parts.some((q) => q.yes.length > 1 || q.no.length > 0);
  const text =
    mode === "field" ? (p.likes.size + p.drops.size > 0 || p.set.some(Boolean) ? "" : "Hold what you like. Throw out what you don't.")
    : mode === "breed" ? (b.picks.length > 0 || b.litters.length > 1 ? "" : "Pick one or more, then breed.")
    : p.look === "wall" ? (p.parts.length ? "" : "Point at a part you like, or start from one below.")
    : answered ? "" : `${matchMedia("(pointer: coarse)").matches ? "Tap" : "Click"} what is the same. Throw out what is not.`;
  // The words stay while the line goes away.
  const last = useRef(text);
  if (text) last.current = text;
  return <p className="play-hint" data-off={!text || undefined} style={{ bottom: inset }}>{last.current}</p>;
}

export function PlayDock({ stage, mode }: { stage: Stage | null; mode: Mode }) {
  if (mode === "field") return <FieldDock />;
  if (mode === "detail") return <DetailDock stage={stage} />;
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

// The parts on the shelf, and under it what fits the moment: parts to start
// from, or the part on show with its name.
function DetailDock({ stage }: { stage: Stage | null }) {
  const p = usePlay();
  const now = p.part;
  const about = now && p.about.get(now.id);
  const several = p.look === "both" || p.look === "between";
  const wall = p.look === "wall";
  return (
    <div className="play-dock detail-dock">
      <div className="play-line">
        <div className="shelf">
          {p.parts.map((q) => (
            <motion.button key={q.id} layout initial={{ scale: 0 }} animate={{ scale: 1 }} transition={SPRING} aria-pressed={q.id === p.active} aria-label={q.name || p.about.get(q.id)?.name || "Part"} onClick={() => p.show(q.id === p.active ? null : q.id)}>
              <Crop id={q.yes[0].ref} x={q.yes[0].x} y={q.yes[0].y} r={q.yes[0].r} />
            </motion.button>
          ))}
          <button className="add" aria-label="Another part" aria-pressed={wall} disabled={wall} onClick={() => p.show(null)}><Icon.plus /></button>
        </div>
        {p.parts.length > 1 && (
          <div className="pairs">
            <button aria-pressed={p.look === "both"} onClick={() => p.show(p.look === "both" ? null : "both")}>{p.parts.length > 2 ? "All" : "Both"}</button>
            <button aria-pressed={p.look === "between"} onClick={() => p.show(p.look === "between" ? null : "between")}>Between</button>
          </div>
        )}
      </div>
      {wall ? <Motifs stage={stage} /> : (
        <div className="play-line named">
          {now ? (
            <>
              <input
                key={now.id} defaultValue={now.name} placeholder={about?.name || "Name this part"} maxLength={40} aria-label="Name of this part" spellCheck={false} enterKeyHint="done"
                onBlur={(e) => e.target.value.trim() !== now.name && p.changePart(now.id, { name: e.target.value.trim() })} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              />
              <span>{about ? `${about.count} images` : ""}</span>
              <button className="round plain" aria-label="Remove this part" onClick={() => p.removePart(now.id)}><Icon.bin /></button>
            </>
          ) : <p>{several && (p.look === "between" ? "From one part to the next" : p.together ? "Images that have them all" : "None has them all. These come closest.")}</p>}
          <button className="round plain" aria-label="Save a sheet of the parts" onClick={() => stage && void saveSheet(stage.player.wall)}><Icon.take /></button>
        </div>
      )}
      {wall ? <Slide label="Size" value={(p.lens - 0.04) / 0.36} set={(v) => { p.lens = 0.04 + v * 0.36; p.emit(); }} /> : <Slide label="Closer" value={p.close} set={(v) => { p.close = v; p.emit(); }} />}
    </div>
  );
}

function Slide({ label, value, set }: { label: string; value: number; set: (v: number) => void }) {
  const el = useRef<HTMLDivElement>(null);
  const at = (x: number) => {
    const r = el.current!.getBoundingClientRect();
    set(clamp((x - r.left - 22) / (r.width - 44)));
  };
  const drag = useDrag({ start: (d) => at(d.x), move: (d) => at(d.x) });
  return (
    <div
      className="dial small" ref={el} {...drag} role="slider" tabIndex={0} aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)}
      onKeyDown={(e) => {
        const d = e.key === "ArrowRight" ? 0.06 : e.key === "ArrowLeft" ? -0.06 : 0;
        if (d) set(clamp(value + d));
      }}
    >
      <div className="dial-fill" style={{ width: `calc(${value * 100}% + ${44 - value * 44}px)` }}><i /></div>
      <span className="dial-name">{label}</span>
    </div>
  );
}

// Parts that come back in many images, found before (scripts/motifs.ts). What
// comes back in the images someone likes is put first.
function Motifs({ stage }: { stage: Stage | null }) {
  const p = usePlay();
  const liked = new Set([...p.likes.keys()].map((r) => store.lib.indexOf(r)));
  const own = (m: (typeof motifs)[number]) => m.in.filter((i) => liked.has(i)).length;
  const list = motifs.map((m, k) => ({ m, s: own(m) * 100 - k })).sort((a, b) => b.s - a.s).map((q) => q.m);
  return (
    <div className="motifs" aria-label="Parts that come back in your images">
      {list.map((m) => {
        const ref = store.lib.items[m.i]?.id;
        return ref ? (
          <button key={m.i} aria-label={`A part in ${m.in.length} images`} onClick={() => stage?.player.wall.start({ ref, x: m.x, y: m.y, r: m.r })}><Crop id={ref} x={m.x} y={m.y} r={m.r} /></button>
        ) : null;
      })}
    </div>
  );
}

async function saveSheet(wall: Wall) {
  try {
    await give([await drawSheet(wall)]);
  } catch (err) {
    session.set({ status: err instanceof Error ? err.message : "Not saved" });
  }
}

// A round piece of an image: a middle and a radius.
export function Crop({ id, x, y, r = 0.15 }: { id: string; x: number; y: number; r?: number }) {
  const it = store.lib.get(id);
  if (!it) return null;
  const a = store.aspect(id);
  const h = Math.max(1 / (2.3 * r), 1.02, 1.02 / a); // height of the image in crops
  const w = h * a;
  return <span className="crop" style={{ backgroundImage: `url("${it.thumb}")`, backgroundSize: `${w * 100}% ${h * 100}%`, backgroundPosition: `${pos(x, w)}% ${pos(y, h)}%` }} />;
}
// CSS counts from the free space, not from the image.
const pos = (v: number, size: number) => clamp((v * size - 0.5) / (size - 1)) * 100;
