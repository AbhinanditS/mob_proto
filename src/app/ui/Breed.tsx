"use client";

// Breed: a litter of sketches drawn by small programs. Pick, breed, repeat.
// Opened large, a sketch bends under the finger.

import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { AnimatePresence, motion } from "motion/react";
import type { Stage } from "../engine/stage";
import { breeding, partOf } from "../play/breed";
import { CanvasPen, drawMarks, drawPhoto, H, isPhoto, SvgPen, W, type GeneKey, type Sketch, type Source } from "../play/sketch";
import { play } from "../play/state";
import { store } from "../store";
import { TERMS } from "../lexicon";
import { give } from "../take";
import { session } from "../session";
import { clamp } from "../types";
import { useDrag } from "./hooks";
import { Icon } from "./icons";
import { SPRING } from "./Morph";

const zero = () => 0;
function useBreeding() {
  useSyncExternalStore(breeding.subscribe, breeding.snapshot, zero);
  return breeding;
}

// ---- images as sources -------------------------------------------------------------

const photos = new Map<string, Promise<HTMLImageElement | null>>();
const loaded = new Map<string, HTMLImageElement>();
function photo(ref: string): Promise<HTMLImageElement | null> {
  let p = photos.get(ref);
  if (!p) {
    p = new Promise((ok) => {
      const el = new Image();
      el.onload = () => {
        loaded.set(ref, el);
        ok(el);
      };
      el.onerror = () => ok(null);
      el.src = store.lib.get(ref)?.thumb ?? "";
    });
    photos.set(ref, p);
  }
  return p;
}

function sourceOf(stage: Stage, key: string): Source | null {
  const { ref, at } = partOf(key);
  const px = stage.pixels(ref);
  const colours = store.lib.coloursOf(ref);
  const it = store.lib.get(ref);
  if (!px || !colours || !it) return null;
  const aspect = it.w / it.h || 1;
  const look = store.lib.lookOf(ref);
  const el = loaded.get(ref) ?? null;
  const z = store.lib.wordsOf(store.lib.indexOf(ref));
  const own = play.traits(3);
  const words = own.length ? own : TERMS.map((_, i) => i).sort((a, b) => z[b] - z[a]).slice(0, 3).map((i) => TERMS[i].label);
  return {
    px, aspect, colours, words, photo: el, pw: el?.naturalWidth ?? 0, ph: el?.naturalHeight ?? 0,
    look: at ? { ...look, frame: [at[0], at[1], (at[2] * 1.25) / aspect, at[2] * 1.25] } : look,
  };
}

function paint(stage: Stage, s: Sketch, canvas: HTMLCanvasElement, w: number) {
  const form = sourceOf(stage, s.form);
  const tint = sourceOf(stage, s.tint);
  const other = sourceOf(stage, s.other);
  const ctx = canvas.getContext("2d");
  if (!form || !tint || !other || !ctx) return;
  const k = w / W;
  const cw = Math.round(w);
  const ch = Math.round(H * k);
  if (canvas.width !== cw || canvas.height !== ch) {
    canvas.width = cw;
    canvas.height = ch;
  }
  ctx.setTransform(k, 0, 0, k, 0, 0);
  if (isPhoto(s.rule)) drawPhoto(ctx, s, form, other, tint);
  else drawMarks(new CanvasPen(ctx, k), s, form, tint);
}

const needs = (s: Sketch) => (isPhoto(s.rule) ? [s.form, s.other] : []).map((k) => photo(partOf(k).ref));

const Drawing = React.memo(function Drawing({ stage, sketch, live }: { stage: Stage; sketch: Sketch; live?: boolean }) {
  const el = useRef<HTMLCanvasElement>(null);
  const [there, setThere] = useState(false);
  useEffect(() => {
    let on = true;
    let raf = 0;
    const go = () => {
      const c = el.current;
      if (!on || !c) return;
      paint(stage, sketch, c, c.clientWidth * Math.min(window.devicePixelRatio || 1, 2));
      setThere(true);
    };
    if (live) raf = requestAnimationFrame(go);
    else void Promise.all(needs(sketch)).then(() => (raf = requestAnimationFrame(go)));
    return () => {
      on = false;
      cancelAnimationFrame(raf);
    };
  }, [stage, sketch, live]);
  return <canvas ref={el} style={{ opacity: there ? 1 : 0 }} />;
});

// ---- the litter ------------------------------------------------------------------------

export function Breed({ stage }: { stage: Stage }) {
  const b = useBreeding();
  const [grid, setGrid] = useState<{ cols: number; w: number } | null>(null);
  useLayoutEffect(() => {
    const read = () => {
      const wide = window.innerWidth;
      const pad = wide < 600 ? 12 : 24;
      const gap = wide < 600 ? 8 : 14;
      const h = window.innerHeight - stage.safeTop - 66 - stage.dockInset - 10;
      // As many as fit in two rows, or in three on a phone.
      const rows = wide < 600 ? 3 : h > 760 ? 3 : 2;
      const th = (h - gap * (rows - 1)) / rows;
      const cols = Math.max(2, Math.min(6, Math.floor((wide - pad * 2 + gap) / (th * (W / H) + gap))));
      const w = Math.min(th * (W / H), (wide - pad * 2 - gap * (cols - 1)) / cols);
      setGrid((g) => (g && g.cols === cols && Math.abs(g.w - w) < 1 ? g : { cols, w }));
      return cols * rows;
    };
    let n = read();
    void breeding.open(n);
    const again = () => {
      n = read();
      breeding.room(n);
    };
    const t = setTimeout(again, 300); // the dock has its size now
    window.addEventListener("resize", again);
    return () => {
      clearTimeout(t);
      window.removeEventListener("resize", again);
    };
  }, [stage]);
  const big = b.find(b.large);
  return (
    <>
    <div className="breed" style={{ top: stage.safeTop + 66, bottom: stage.dockInset + 8 }}>
      {grid && (
        <div className="litter" style={{ gridTemplateColumns: `repeat(${grid.cols}, ${grid.w}px)` }}>
          {b.now.map((s, i) => {
            const on = b.picks.includes(s.id);
            return (
              <div key={i} className="sketch" data-on={on || undefined}>
                <AnimatePresence initial={false}>
                  <motion.button
                    key={s.id} aria-pressed={on} aria-label={`${s.rule} sketch`} onClick={() => breeding.pick(s.id)} whileTap={{ scale: 0.97 }}
                    initial={{ opacity: 0, scale: 0.86 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 1.04, transition: { duration: 0.18 } }} transition={{ ...SPRING, delay: i * 0.03 }}
                  >
                    <Drawing stage={stage} sketch={s} />
                  </motion.button>
                </AnimatePresence>
                <AnimatePresence>{on && <motion.i className="tick" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} transition={SPRING}><Icon.check /></motion.i>}</AnimatePresence>
                <button className="open" aria-label="Open" onClick={() => { breeding.large = s.id; breeding.emit(); }}><Icon.expand /></button>
              </div>
            );
          })}
        </div>
      )}
    </div>
    <AnimatePresence>{big && <Large key="large" stage={stage} sketch={big} />}</AnimatePresence>
    </>
  );
}

// What a finger changes: left and right the grain, up and down the strength.
const BEND: Record<string, [GeneKey, GeneKey]> = {
  lines: ["angle", "wave"], dots: ["angle", "grain"], tiles: ["grain", "weight"], rings: ["wave", "grain"], flow: ["angle", "wave"], words: ["grain", "weight"], paper: ["weight", "round"],
  weave: ["shift", "grain"], discs: ["shift", "weight"], joiner: ["shift", "wave"], shards: ["shift", "grain"],
};

function Large({ stage, sketch: s }: { stage: Stage; sketch: Sketch }) {
  const b = useBreeding();
  const from = useRef(s.n);
  const box = useRef<HTMLDivElement>(null);
  const [kx, ky] = BEND[s.rule];
  const drag = useDrag({
    start: () => void (from.current = s.n),
    move: (d) => {
      if (!d.moved || !box.current) return;
      const w = box.current.clientWidth;
      breeding.bend(s.id, { [kx]: clamp(from.current[kx] + d.dx / w), [ky]: clamp(from.current[ky] - d.dy / w) });
    },
  });
  const close = () => {
    breeding.large = null;
    breeding.emit();
  };
  const step = (d: number) => {
    const list = b.now;
    breeding.large = list[(list.findIndex((x) => x.id === s.id) + d + list.length) % list.length].id;
    breeding.emit();
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopImmediatePropagation();
        close();
      } else if (e.key === "ArrowRight") step(1);
      else if (e.key === "ArrowLeft") step(-1);
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  });
  const png = async () => {
    await Promise.all(needs(s));
    const c = document.createElement("canvas");
    paint(stage, s, c, 1600);
    return new Promise<Blob>((ok, no) => c.toBlob((x) => (x ? ok(x) : no(new Error("The picture is too large for this browser"))), "image/png"));
  };
  const save = async (kind: "svg" | "png") => {
    try {
      let blob: Blob;
      if (kind === "svg") {
        const pen = new SvgPen();
        drawMarks(pen, s, sourceOf(stage, s.form)!, sourceOf(stage, s.tint)!);
        blob = new Blob([pen.toString()], { type: "image/svg+xml" });
      } else blob = await png();
      await give([new File([blob], `river-${s.rule}.${kind}`, { type: blob.type })]);
    } catch (err) {
      session.set({ status: err instanceof Error ? err.message : "Not saved" });
    }
  };
  const keep = async () => {
    const id = await store.addUpload({ blob: await png(), w: 1600, h: 2000 });
    const at = stage.freeSpot(150, W / H);
    store.place(id, at.x, at.y);
    session.set({ play: null, selection: [] });
    breeding.large = null;
    setTimeout(() => stage.frameAll(), 80);
    store.readUpload(id).catch((err) => console.warn("Not read by the vision models:", err));
  };
  const on = b.picks.includes(s.id);
  return (
    <motion.div className="large" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.12 } }} onClick={close}>
      <motion.div className="bend" ref={box} {...drag} onClick={(e) => e.stopPropagation()} initial={{ scale: 0.92 }} animate={{ scale: 1 }} transition={SPRING}>
        <Drawing stage={stage} sketch={s} live={!isPhoto(s.rule) || loaded.has(partOf(s.form).ref)} />
      </motion.div>
      <div className="row" onClick={(e) => e.stopPropagation()}>
        <button className="go black" onClick={() => breeding.pick(s.id)}>{on && <Icon.check />}{on ? "Picked" : "Pick"}</button>
        <button className="seg-button" onClick={keep}>To the table</button>
        {!isPhoto(s.rule) && <button className="seg-button" onClick={() => save("svg")}>SVG</button>}
        <button className="seg-button" onClick={() => save("png")}>PNG</button>
      </div>
    </motion.div>
  );
}

export function BreedDock() {
  const b = useBreeding();
  const el = useRef<HTMLDivElement>(null);
  const set = (x: number) => {
    const r = el.current!.getBoundingClientRect();
    breeding.far = clamp((x - r.left - 24) / (r.width - 48));
    breeding.emit();
  };
  const drag = useDrag({ start: (d) => set(d.x), move: (d) => set(d.x) });
  const n = b.litters.length;
  return (
    <div className="play-dock breed-dock">
      <div className="play-line">
        <div className="pool">
          {b.pool.slice(0, 7).map((k) => {
            const it = store.lib.get(partOf(k).ref);
            return it ? <img key={k} src={it.thumb} alt="" draggable={false} /> : null;
          })}
        </div>
        <button className="round plain" aria-label="One step back" disabled={n < 2} onClick={() => breeding.back()}><Icon.undo /></button>
      </div>
      <div className="row">
        <div className="dial" ref={el} {...drag} role="slider" tabIndex={0} aria-label="How different the next ones are" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(b.far * 100)}
          onKeyDown={(e) => {
            const d = e.key === "ArrowRight" ? 0.06 : e.key === "ArrowLeft" ? -0.06 : 0;
            if (d) { breeding.far = clamp(b.far + d); breeding.emit(); }
          }}
        >
          <div className="dial-fill" style={{ width: `calc(${b.far * 100}% + ${48 - b.far * 48}px)` }}><i /></div>
          <span className="dial-name">{b.far < 0.3 ? "Closer" : b.far < 0.65 ? "Related" : "Wilder"}</span>
        </div>
        <button className="go" onClick={() => breeding.next()}>{b.picks.length ? "Breed" : "New"}</button>
      </div>
    </div>
  );
}
