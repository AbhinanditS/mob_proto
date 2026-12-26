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
import { Slide } from "./Slide";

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
      {mode === "detail" && (
        <>
          <DetailHead stage={stage} />
          <h3 className="wall-tag" ref={(el) => void (stage.player.wall.tag = el)} />
        </>
      )}
      {mode !== "detail" && <Hint key={mode} mode={mode} inset={mode === "breed" ? (wide ? 104 : 196) : wide ? 124 : 226} />}
    </>
  );
}

// One line until the first move.
function Hint({ mode, inset }: { mode: Mode; inset: number }) {
  const p = usePlay();
  const b = breeding;
  useSyncExternalStore(b.subscribe, b.snapshot, zero);
  const text = mode === "field"
    ? (p.likes.size + p.drops.size > 0 || p.set.some(Boolean) ? "" : "Hold what you like. Throw out what you don't.")
    : (b.picks.length > 0 || b.litters.length > 1 ? "" : "Pick what you like, then breed. Open one to change it.");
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

// ---- Detail: one step at a time -----------------------------------------------------------

const tapOrClick = () => (matchMedia("(pointer: coarse)").matches ? "Tap" : "Click");

// Always says where you are and what you can do.
function DetailHead({ stage }: { stage: Stage }) {
  const p = usePlay();
  const now = p.part;
  const n = now ? (p.about.get(now.id)?.count ?? 0) : 0;
  const mix = p.mix.length;
  const [title, line] = now
    ? [n > 1 ? `Found in ${n} images` : "Only in this image", "Tick what is the same. Cross out what is not."]
    : p.look === "both"
      ? [p.together ? `${p.together} ${p.together === 1 ? "image has" : "images have"} ${mix > 2 ? `all ${mix}` : "both"}` : `No image has ${mix > 2 ? "them all" : "both"}`, p.together ? "Your details, together in one image." : "These come closest."]
      : p.look === "between"
        ? ["From one to the other", "Each step is a little closer to the next detail."]
        : [`${tapOrClick()} a detail you like`, "River finds the same detail in your other images."];
  return (
    <div className="detail-head" style={{ top: stage.safeTop + 66 }}>
      {p.look !== "wall" && <button className="round float" aria-label="Back to all images" onClick={() => p.back()}><Icon.back /></button>}
      <div>
        <h2>{title}</h2>
        <p>{line}</p>
      </div>
    </div>
  );
}

function DetailDock({ stage }: { stage: Stage | null }) {
  const p = usePlay();
  if (p.part) return <Finding key={p.part.id} />;
  return p.look === "wall" ? <Starting stage={stage} /> : <Combining stage={stage} />;
}

// All images are on show: the details that are kept, and some to start from.
function Starting({ stage }: { stage: Stage | null }) {
  const p = usePlay();
  const kept = p.kept;
  return (
    <div className="play-dock detail-dock">
      {kept.length > 0 && (
        <div className="play-line own">
          <h3>Your details</h3>
          <div className="shelf">
            {kept.map((q) => (
              <motion.button key={q.id} layout initial={{ scale: 0 }} animate={{ scale: 1 }} transition={SPRING} aria-label={q.name || p.about.get(q.id)?.name || "Detail"} onClick={() => p.show(q.id)}>
                <Crop id={q.yes[0].ref} x={q.yes[0].x} y={q.yes[0].y} r={q.yes[0].r} />
              </motion.button>
            ))}
          </div>
          {kept.length > 1 ? <button className="go black" onClick={() => p.show("both")}>Combine</button> : <em>Keep one more to combine</em>}
        </div>
      )}
      <div className="play-line start">
        <h3>{kept.length ? "Or take one of these" : "Or start with one of these"}</h3>
        <Motifs stage={stage} />
      </div>
    </div>
  );
}

// One detail and where it was found.
function Finding() {
  const p = usePlay();
  const now = p.part!;
  const name = p.about.get(now.id)?.name;
  return (
    <div className="play-dock detail-dock finding">
      <div className="play-line named">
        <Crop id={now.yes[0].ref} x={now.yes[0].x} y={now.yes[0].y} r={now.yes[0].r} />
        <input
          defaultValue={now.name} placeholder={name || "Give it a name"} maxLength={40} aria-label="Name of this detail" spellCheck={false} enterKeyHint="done"
          onBlur={(e) => e.target.value.trim() !== now.name && p.changePart(now.id, { name: e.target.value.trim() })} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        />
      </div>
      <Slide label="Zoom in" value={p.close} set={(v) => { p.close = v; p.emit(); }} />
      {now.kept ? <button className="go black" onClick={() => p.removePart(now.id)}><Icon.bin />Remove</button> : <button className="go" onClick={() => p.keepPart(now.id)}>Keep</button>}
    </div>
  );
}

// Two or more details at once.
function Combining({ stage }: { stage: Stage | null }) {
  const p = usePlay();
  const mix = p.mix;
  return (
    <div className="play-dock detail-dock combining">
      <div className="shelf">
        {p.kept.map((q) => {
          const on = mix.includes(q);
          return (
            <button key={q.id} aria-pressed={on} aria-label={q.name || p.about.get(q.id)?.name || "Detail"} disabled={on && mix.length < 3} onClick={() => p.changePart(q.id, { off: on })}>
              <Crop id={q.yes[0].ref} x={q.yes[0].x} y={q.yes[0].y} r={q.yes[0].r} />
            </button>
          );
        })}
      </div>
      <div className="pairs">
        <button aria-pressed={p.look === "both"} onClick={() => p.show("both")}>{mix.length > 2 ? "Has all" : "Has both"}</button>
        <button aria-pressed={p.look === "between"} onClick={() => p.show("between")}>In between</button>
      </div>
      <button className="go black" onClick={() => stage && void saveSheet(stage.player.wall)}><Icon.take />Save sheet</button>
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
          <button key={m.i} aria-label={`A part in ${m.in.length} images`} onClick={() => stage?.player.wall.start({ ref, x: m.x, y: m.y, r: m.r }, true)}><Crop id={ref} x={m.x} y={m.y} r={m.r} /></button>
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
