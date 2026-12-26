"use client";

// Breed: a page of sketches drawn by small programs. Pick, breed, repeat. What
// should stay the same on a page is held in the dock. Opened, a sketch can be
// changed in every way: its program, its shape, its colours and its images.

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AnimatePresence, motion } from "motion/react";
import type { Stage } from "../engine/stage";
import { alike, breeding, palettesOf, partOf, type Hold } from "../play/breed";
import { hex } from "../colour";
import { CanvasPen, COMMON, drawMarks, drawPhoto, FAMILIES, H, isPhoto, nameOfRule, SvgPen, USES, W, type GeneKey, type Sketch, type Source } from "../play/sketch";
import { play } from "../play/state";
import { store } from "../store";
import { TERMS } from "../lexicon";
import { give } from "../take";
import { session } from "../session";
import { clamp } from "../types";
import { useDrag } from "./hooks";
import { Icon } from "./icons";
import { SPRING } from "./Morph";
import { Slide } from "./Slide";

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
  const ctx = canvas.getContext("2d", { willReadFrequently: isPhoto(s.rule) });
  if (!form || !tint || !other || !ctx) return;
  const k = w / W;
  const cw = Math.round(w);
  const ch = Math.round(H * k);
  if (canvas.width !== cw || canvas.height !== ch) {
    canvas.width = cw;
    canvas.height = ch;
  }
  ctx.save();
  ctx.setTransform(k, 0, 0, k, 0, 0);
  if (isPhoto(s.rule)) drawPhoto(ctx, s, form, other, tint, s.rule === "mosaic" ? stage.crowd() : null);
  else drawMarks(new CanvasPen(ctx, k), s, form, tint);
  ctx.restore();
}

const needs = (s: Sketch) => (isPhoto(s.rule) ? [s.form, s.other] : []).map((k) => photo(partOf(k).ref));

// Sketches are drawn a few at a time, so that a page of them never stops the
// screen.
const queue = new Map<object, () => void>();
let running = false;
function later(key: object, fn: () => void) {
  queue.set(key, fn);
  if (running) return;
  running = true;
  const run = () => {
    const from = performance.now();
    for (const [k, f] of queue) {
      queue.delete(k);
      f();
      if (performance.now() - from > 12) break;
    }
    if (queue.size) requestAnimationFrame(run);
    else running = false;
  };
  requestAnimationFrame(run);
}

const Drawing = React.memo(function Drawing({ stage, sketch, live }: { stage: Stage; sketch: Sketch; live?: boolean }) {
  const el = useRef<HTMLCanvasElement>(null);
  const key = useRef({});
  const [there, setThere] = useState(false);
  useEffect(() => {
    let on = true;
    let raf = 0;
    const me = key.current;
    const go = () => {
      const c = el.current;
      if (!on || !c) return;
      paint(stage, sketch, c, c.clientWidth * Math.min(window.devicePixelRatio || 1, 2));
      setThere(true);
    };
    if (live) raf = requestAnimationFrame(go);
    else void Promise.all(needs(sketch)).then(() => on && later(me, go));
    return () => {
      on = false;
      cancelAnimationFrame(raf);
      queue.delete(me);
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
                <span className="rule">{nameOfRule(s.rule)}</span>
                <button className="open" aria-label={`Change this ${nameOfRule(s.rule)} sketch`} onClick={() => { breeding.large = s.id; breeding.emit(); }}><Icon.tune /></button>
              </div>
            );
          })}
        </div>
      )}
    </div>
    <AnimatePresence>{big && <Studio key="studio" stage={stage} sketch={big} />}</AnimatePresence>
    </>
  );
}

// ---- one sketch, open to every change -----------------------------------------------------

const TABS = ["Program", "Shape", "Colour", "Image"] as const;
type Tab = (typeof TABS)[number];

function Studio({ stage, sketch: s }: { stage: Stage; sketch: Sketch }) {
  const b = useBreeding();
  const [tab, setTab] = useState<Tab>("Program");
  const from = useRef(s.n);
  const box = useRef<HTMLDivElement>(null);
  // Dragging on the sketch changes the first two things its program can do.
  const [kx, ky] = Object.keys(USES[s.rule]) as GeneKey[];
  const drag = useDrag({
    start: () => void (from.current = s.n),
    move: (d) => {
      if (!d.moved || !box.current) return;
      const w = box.current.clientWidth;
      breeding.edit(s.id, { n: { [kx]: clamp(from.current[kx] + d.dx / w), [ky]: clamp(from.current[ky] - d.dy / w) } });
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
      } else if ((e.target as HTMLElement).closest("[role=slider]")) return;
      else if (e.key === "ArrowRight") step(1);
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
    <motion.div className="studio" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.12 } }}>
      <button className="round float studio-close" aria-label="Back to the page" onClick={close}><Icon.close /></button>
      <div className="studio-view">
        <motion.div className="bend" ref={box} {...drag} initial={{ scale: 0.94 }} animate={{ scale: 1 }} transition={SPRING}>
          <Drawing stage={stage} sketch={s} live={!isPhoto(s.rule) || needs(s).length === 0 || [s.form, s.other].every((k) => loaded.has(partOf(k).ref))} />
        </motion.div>
      </div>
      <div className="studio-side">
        <div className="tabs" role="tablist">
          {TABS.map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>
              {tab === t && <motion.i layoutId="studio-tab" transition={SPRING} />}
              <span>{t}</span>
            </button>
          ))}
        </div>
        <div className="studio-body" key={tab}>
          {tab === "Program" ? <Programs stage={stage} s={s} /> : tab === "Shape" ? <Shape s={s} /> : tab === "Colour" ? <Colours s={s} /> : <Images s={s} />}
        </div>
        <div className="studio-end">
          <button className="go black" onClick={() => breeding.pick(s.id)}>{on && <Icon.check />}{on ? "Picked" : "Pick"}</button>
          <button className="seg-button" onClick={() => breeding.set(s.id)}>Make a set</button>
          <span>
            <button className="seg-button" onClick={keep} aria-label="Put it on the table"><Icon.table /></button>
            {!isPhoto(s.rule) && <button className="seg-button" onClick={() => save("svg")}>SVG</button>}
            <button className="seg-button" onClick={() => save("png")}>PNG</button>
          </span>
        </div>
      </div>
    </motion.div>
  );
}

// Every program on this very image, with these colours.
function Programs({ stage, s }: { stage: Stage; s: Sketch }) {
  // The small pictures follow the image and the colours, not every slider.
  const look = JSON.stringify([s.form, s.other, s.tint, s.inks, s.n.tone, s.n.margin]);
  const list = useMemo(() => {
    const base = { ...s, n: { ...s.n } };
    return FAMILIES.map((f) => ({ name: f.name, items: f.rules.map((rule): Sketch => ({ ...base, id: `t-${rule}`, rule, n: { ...base.n, grain: base.n.grain * 0.7 } })) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [look]);
  return (
    <>
      {list.map((f) => (
        <section key={f.name}>
          <h3>{f.name}</h3>
          <div className="programs">
            {f.items.map((q) => (
              <button key={q.rule} aria-pressed={s.rule === q.rule} onClick={() => breeding.edit(s.id, { rule: q.rule })}>
                <i><Drawing stage={stage} sketch={q} /></i>
                <span>{nameOfRule(q.rule)}</span>
              </button>
            ))}
          </div>
        </section>
      ))}
    </>
  );
}

function Shape({ s }: { s: Sketch }) {
  const row = (names: Partial<Record<GeneKey, string>>) => (Object.entries(names) as [GeneKey, string][]).map(([k, name]) => <Slide key={k} label={name} value={s.n[k]} set={(v) => breeding.edit(s.id, { n: { [k]: v } })} />);
  return (
    <>
      <section>
        <h3>{nameOfRule(s.rule)}</h3>
        <div className="slides">{row(USES[s.rule])}</div>
      </section>
      <section>
        <h3>Picture</h3>
        <div className="slides">{row({ ...COMMON, ...(isPhoto(s.rule) ? {} : { cutout: "Cut out" }) })}</div>
      </section>
      <button className="seg-button wide" onClick={() => breeding.edit(s.id, { seed: Math.random() })}><Icon.again />Shuffle the details</button>
    </>
  );
}

function Colours({ s }: { s: Sketch }) {
  const b = useBreeding();
  const list = useMemo(() => palettesOf([...new Set([...b.pool, s.form, s.other])]), [b.pool, s.form, s.other]);
  const now = JSON.stringify(s.inks);
  return (
    <>
      <section>
        <h3>From your images</h3>
        <div className="inks">
          {list.map((p) => (
            <button key={p.key} aria-pressed={JSON.stringify(p.inks) === now} aria-label="Colours" onClick={() => breeding.edit(s.id, { inks: p.inks })} style={{ background: hex(p.inks.ground) }}>
              {[p.inks.ink, p.inks.accent, p.inks.mid].map((c, i) => <i key={i} style={{ background: hex(c) }} />)}
            </button>
          ))}
        </div>
      </section>
      {s.inks && (
        <section>
          <h3>Change places</h3>
          <div className="row">
            <button className="seg-button" onClick={() => breeding.edit(s.id, { inks: { ...s.inks!, ground: s.inks!.ink, ink: s.inks!.ground } })}>Paper and ink</button>
            <button className="seg-button" onClick={() => breeding.edit(s.id, { inks: { ...s.inks!, ink: s.inks!.accent, accent: s.inks!.ink } })}>Ink and accent</button>
          </div>
        </section>
      )}
      {isPhoto(s.rule) && <Slide label={s.n.tone > 0.5 ? "In these inks" : "As photographed"} value={s.n.tone} set={(v) => breeding.edit(s.id, { n: { tone: v } })} />}
      <button className="check" role="switch" aria-checked={b.hold.colour} onClick={() => breeding.keep("colour")}><i>{b.hold.colour && <Icon.check />}</i>Same colours on the whole page</button>
    </>
  );
}

function Images({ s }: { s: Sketch }) {
  const b = useBreeding();
  const more = useMemo(() => alike(b.pool, 12), [b.pool]);
  const row = (k: "form" | "other") => (
    <div className="thumbs">
      {[...new Set([s[k], ...b.pool, ...more])].map((key) => {
        const it = store.lib.get(partOf(key).ref);
        return it ? <button key={key} aria-pressed={s[k] === key} aria-label="Use this image" onClick={() => breeding.edit(s.id, { [k]: key })}><img src={it.thumb} alt="" draggable={false} /></button> : null;
      })}
    </div>
  );
  return (
    <>
      <section>
        <h3>Drawn from</h3>
        {row("form")}
      </section>
      {isPhoto(s.rule) && s.rule !== "sorted" && s.rule !== "mosaic" && (
        <section>
          <h3>Second image</h3>
          {row("other")}
        </section>
      )}
    </>
  );
}

// ---- the dock ---------------------------------------------------------------------------------

const HOLDS: { k: keyof Hold; name: string }[] = [{ k: "colour", name: "Colours" }, { k: "program", name: "Program" }, { k: "image", name: "Image" }];

export function BreedDock() {
  const b = useBreeding();
  return (
    <div className="play-dock breed-dock">
      <div className="play-line">
        <div className="pool">
          {b.pool.slice(0, 6).map((k) => {
            const it = store.lib.get(partOf(k).ref);
            return it ? <img key={k} src={it.thumb} alt="" draggable={false} /> : null;
          })}
        </div>
        <button className="round plain" aria-label="One step back" disabled={b.litters.length < 2} onClick={() => breeding.back()}><Icon.undo /></button>
      </div>
      <div className="holds" role="group" aria-label="Keep the same">
        <span>Same</span>
        {HOLDS.map((h) => <button key={h.k} aria-pressed={b.hold[h.k]} onClick={() => breeding.keep(h.k)}>{h.name}</button>)}
      </div>
      <Slide className="far" label={b.far < 0.3 ? "Closer" : b.far < 0.65 ? "Related" : "Wilder"} value={b.far} set={(v) => { breeding.far = v; breeding.emit(); }} />
      <button className="go" onClick={() => breeding.next()}>{b.picks.length ? `Breed ${b.picks.length}` : "New page"}</button>
    </div>
  );
}
