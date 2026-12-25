"use client";

// Options for a set of images. The page reads from top to bottom as the path
// taken: the images and what to take from each, then round after round with the
// words that led to it. The dock below holds the next direction.

import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AnimatePresence, motion } from "motion/react";
import { hex } from "../colour";
import type { Stage } from "../engine/stage";
import { session } from "../session";
import { store } from "../store";
import { briefOf, MAKES, makeName, optionOf, optionsOf, PER_ROUND, studies, TAKES, topWords, type Option, type Round, type Study } from "../study";
import { give } from "../take";
import { isVersion } from "../types";
import { useAbilities, useSession, useSnap, useStore } from "./hooks";
import { Icon } from "./icons";
import { SOFT, SPRING } from "./Morph";

const zero = () => 0;
export function useStudies() {
  useSyncExternalStore(studies.subscribe, studies.snapshot, zero);
  return studies;
}

export function openStudy(refs: string[]) {
  if (refs.length === 0) return;
  const s = studies.open(refs);
  session.set({ study: s.id, large: null, focus: null, buds: null, use: null, sheet: "closed" });
}

// Back to the table. What was picked comes along.
export async function closeStudy(stage: Stage | null) {
  const id = session.state.study;
  session.set({ study: null, large: null });
  if (!id || !stage) return;
  const made = await studies.keep(id);
  if (made.length === 0) return;
  const placed = made.map((image) => {
    const spot = stage.freeSpot(150, store.aspect(image));
    return store.place(image, spot.x, spot.y);
  });
  session.select(placed);
  setTimeout(() => stage.frameAll(), 60);
  for (const image of made) await store.readUpload(image).catch((err) => console.warn("Not read by the vision models:", err));
}

function Source({ stage, id }: { stage: Stage; id: string }) {
  const v = isVersion(id) ? store.lib.version(store.doc, id) : undefined;
  const snap = useSnap(stage, v);
  const src = v ? snap : store.lib.get(id)?.thumb;
  return src ? <img src={src} alt="" draggable={false} style={{ aspectRatio: v ? 1 : store.aspect(id) }} /> : null;
}

export function StudyView({ stage, study }: { stage: Stage; study: Study }) {
  useStudies();
  const s = useSession();
  const can = useAbilities();
  const page = useRef<HTMLDivElement>(null);
  const last = study.rounds[study.rounds.length - 1];

  // A new round is brought into view; so is the last one on return.
  const lastId = last?.id;
  const first = useRef(true);
  useEffect(() => {
    if (!lastId) return;
    const el = page.current?.querySelector(`[data-round="${lastId}"]`);
    el?.scrollIntoView({ block: "start", behavior: first.current ? "auto" : "smooth" });
    first.current = false;
  }, [lastId]);

  // The colours of the sources fill the places of pictures that are not there yet.
  const tints = study.sources.flatMap((r) => (isVersion(r) ? [] : store.lib.coloursOf(r)?.swatches.slice(0, 3).map((q) => hex(q.lab)) ?? []));

  return (
    <motion.div className="study" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.14 } }} transition={{ duration: 0.2 }}>
      <div className="study-page" ref={page} style={{ paddingTop: stage.safeTop + 72 }}>
        <section className="sources" data-many={study.sources.length > 2 || undefined}>
          {study.sources.map((r, i) => (
            <motion.div key={r} className="source" initial={{ y: 24, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ ...SOFT, delay: i * 0.05 }}>
              <Source stage={stage} id={r} />
              <div className="takes" role="group" aria-label={`What to take from image ${i + 1}`}>
                {TAKES.map((t) => (
                  <button key={t} aria-pressed={study.takes[r]?.includes(t) ?? false} onClick={() => studies.toggleTake(study.id, r, t)}>{t}</button>
                ))}
              </div>
            </motion.div>
          ))}
        </section>
        {!can.picture && can.known && <p className="study-note">Options are drawn by Grok. Set LLM_API_KEY for this app to see them here. Until then you can copy the prompt to another image tool.</p>}
        {study.rounds.map((r) => <RoundView key={r.id} study={study} round={r} tints={tints} />)}
      </div>
      <AnimatePresence>{s.large && optionOf(study, s.large) && <Large key="large" study={study} option={optionOf(study, s.large)!} />}</AnimatePresence>
    </motion.div>
  );
}

function RoundView({ study, round, tints }: { study: Study; round: Round; tints: string[] }) {
  const said = [round.make === "any" ? "" : makeName(round.make), round.note].filter(Boolean).join(": ");
  const from = round.picks.map((p) => optionOf(study, p)).filter((o): o is Option => !!o);
  return (
    <section className="round-of" data-round={round.id}>
      {(said || from.length > 0) && (
        <header>
          {from.map((o) => <img key={o.id} src={studies.url(o)} alt={o.title} />)}
          {said && <h2>{said}</h2>}
        </header>
      )}
      {round.state === "failed" ? <p className="study-note">This round did not arrive. Your picks and words are still below.</p> : (
        <div className="options">
          {round.state === "thinking"
            ? Array.from({ length: PER_ROUND }, (_, i) => <div key={i} className="option"><div className="option-face wait" style={ground(tints, i)} /></div>)
            : round.options.map((o, i) => <Card key={o.id} study={study} option={o} i={i} tints={tints} />)}
        </div>
      )}
    </section>
  );
}

const ground = (tints: string[], i: number): React.CSSProperties => {
  const n = tints.length;
  if (n === 0) return {};
  const c = (k: number) => tints[(i * 2 + k) % n];
  return { background: `radial-gradient(120% 90% at ${20 + ((i * 37) % 60)}% 10%, ${c(0)}, transparent 70%), radial-gradient(110% 90% at ${80 - ((i * 29) % 60)}% 100%, ${c(1)}, transparent 70%), ${c(2)}` };
};

function Card({ study, option, i, tints }: { study: Study; option: Option; i: number; tints: string[] }) {
  const url = studies.url(option);
  const n = study.picks.indexOf(option.id);
  const on = n >= 0;
  return (
    <motion.div className="option" data-on={on || undefined} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SOFT, delay: i * 0.025 }}>
      <motion.button
        className="option-face" aria-pressed={on} aria-label={option.title} whileTap={{ scale: 0.975 }} transition={SPRING}
        onClick={() => (option.state === "failed" ? studies.retry(study.id, option.id) : studies.pick(study.id, option.id))}
      >
        {!url && (
          <span className={`idea${option.state === "failed" ? "" : " wait"}`} style={ground(tints, i)}>
            <span>{option.state === "failed" ? "Not drawn. Tap to try again." : option.line}</span>
          </span>
        )}
        {url && <motion.img src={url} alt={option.line} draggable={false} initial={{ opacity: 0, filter: "blur(18px)", scale: 1.06 }} animate={{ opacity: 1, filter: "blur(0px)", scale: 1 }} transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }} />}
        <AnimatePresence>{on && <motion.i className="tick" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} transition={SPRING}><Icon.check /></motion.i>}</AnimatePresence>
      </motion.button>
      <div className="option-foot">
        <span>{option.title}</span>
        {url && <button aria-label={`Open ${option.title}`} onClick={() => session.set({ large: option.id })}><Icon.expand /></button>}
      </div>
    </motion.div>
  );
}

function Large({ study, option }: { study: Study; option: Option }) {
  const url = studies.url(option);
  const [copied, setCopied] = useState(false);
  const all = optionsOf(study).filter((o) => o.state === "done");
  const at = all.findIndex((o) => o.id === option.id);
  const step = (d: number) => session.set({ large: all[(at + d + all.length) % all.length].id });
  const on = study.picks.includes(option.id);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") step(1);
      else if (e.key === "ArrowLeft") step(-1);
      else if (e.key === " " || e.key === "Enter") studies.pick(study.id, option.id);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  const save = async () => {
    const blob = await studies.blob(option.id);
    if (blob) await give([new File([blob], `${option.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.${blob.type === "image/png" ? "png" : "jpg"}`, { type: blob.type })]);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(option.prompt);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      session.set({ status: "Copy is blocked here" });
    }
  };
  return (
    <motion.div className="large" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.12 } }} onClick={() => session.set({ large: null })}>
      <motion.figure
        key={option.id} initial={{ scale: 0.92, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={SPRING} onClick={(e) => e.stopPropagation()}
        drag="x" dragSnapToOrigin dragElastic={0.5} dragConstraints={{ left: 0, right: 0 }}
        onDragEnd={(_, i) => (Math.abs(i.offset.x) > 70 || Math.abs(i.velocity.x) > 500) && step(i.offset.x < 0 ? 1 : -1)}
      >
        <img src={url} alt={option.line} draggable={false} />
        <figcaption>
          <h2>{option.title}</h2>
          <p>{option.line}</p>
          <div className="row">
            <button className="go black" onClick={() => studies.pick(study.id, option.id)}>{on && <Icon.check />}{on ? "Picked" : "Pick"}</button>
            <button className="round" aria-label="Save as a file" onClick={save}><Icon.take /></button>
            <button className="round" aria-label="Copy the prompt" onClick={copy}>{copied ? <Icon.check /> : <Icon.copy />}</button>
          </div>
        </figcaption>
      </motion.figure>
    </motion.div>
  );
}

// ---- the dock -------------------------------------------------------------------

export function StudyDock({ stage, study }: { stage: Stage | null; study: Study }) {
  useStudies();
  useStore();
  const can = useAbilities();
  const [making, setMaking] = useState(false);
  const [copied, setCopied] = useState(false);
  const last = study.rounds[study.rounds.length - 1];
  const steer = last?.steer ?? [];
  const thinking = last?.state === "thinking";
  const picks = study.picks.map((p) => optionOf(study, p)).filter((o): o is Option => !!o);
  const said = study.note.split(",").map((x) => x.trim());
  const go = () => {
    setMaking(false);
    if (can.picture && !thinking) void studies.go(study.id);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(briefOf(study, (r) => topWords(store.lib.material(store.doc, r)?.z, 5)));
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      session.set({ status: "Copy is blocked here" });
    }
  };
  const makes = making || !last;
  return (
    <div className="study-dock">
      <div className="pills" key={makes ? "makes" : "steer"}>
        {makes ? MAKES.map(([k, name]) => (
          <button
            key={k} aria-pressed={study.make === k}
            onClick={() => {
              studies.change(study.id, () => ({ make: k }));
              setMaking(false);
            }}
          >{name}</button>
        )) : (
          <>
            <button className="lead" onClick={() => setMaking(true)} aria-label="What to make">{makeName(study.make)}</button>
            {steer.map((w) => <button key={w} aria-pressed={said.includes(w)} onClick={() => studies.say(study.id, w)}>{w}</button>)}
          </>
        )}
      </div>
      <form className="row" onSubmit={(e) => { e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur(); go(); }}>
        <div className="say">
          <AnimatePresence initial={false} mode="popLayout">
            {picks.slice(-3).map((o) => (
              <motion.button
                key={o.id} type="button" layout className="picked" aria-label={`Remove ${o.title}`} onClick={() => studies.pick(study.id, o.id)}
                initial={{ scale: 0, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0, opacity: 0 }} transition={SPRING}
              ><img src={studies.url(o)} alt="" /></motion.button>
            ))}
          </AnimatePresence>
          <input
            value={study.note} maxLength={400} enterKeyHint="go" autoComplete="off" aria-label="Your direction"
            placeholder={picks.length ? "What should change?" : last ? "Say where to go next" : "Say what you want, or leave it open"}
            onChange={(e) => {
              const note = e.target.value;
              studies.change(study.id, () => ({ note }));
            }}
          />
        </div>
        {can.picture ? (
          <button type="submit" className={`go${thinking ? " busy" : ""}`} disabled={thinking}>{thinking ? "Thinking" : picks.length ? "More" : `Show ${PER_ROUND}`}</button>
        ) : (
          <>
            {study.sources.length > 1 && <button type="button" className="round" aria-label="Blend on this device" onClick={() => blendHere(stage, study)}><Icon.vary /></button>}
            <button type="button" className="go black" onClick={copy}>{copied ? <Icon.check /> : <Icon.copy />}{copied ? "Copied" : "Prompt"}</button>
          </>
        )}
      </form>
    </div>
  );
}

// Without an image model the surface blend still works on the device.
function blendHere(stage: Stage | null, study: Study) {
  session.set({ study: null });
  const ids = store.table.objects.filter((o) => study.sources.includes(store.refOf(o))).map((o) => o.id);
  if (ids.length > 1) stage?.combine(ids);
}
