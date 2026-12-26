"use client";

// Controls that change a direction. All of them write a draft while they are
// held and keep it as a version when they are let go.

import React, { useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import type { Stage } from "../engine/stage";
import type { Dial as DialKey } from "../session";
import { store } from "../store";
import { MIX_WORDS } from "../synth";
import { clamp, isVersion, lerp, mainMix, MIXES, ROLES, type ParamKey, type Role, type Version } from "../types";
import { useDrag, useSnap } from "./hooks";
import { RoleMark } from "./icons";
import { SPRING } from "./Morph";

const NAMES: Record<ParamKey, string> = { cohesion: "Cohesion", contrast: "Contrast", expression: "Expression", interpretation: "Interpretation", depth: "Depth", scale: "Scale", light: "Light" };
const STATES: Record<ParamKey, string[]> = {
  cohesion: ["Apart", "Near", "Meeting", "Merged", "One"],
  contrast: ["Soft", "Gentle", "Clear", "Strong", "Hard"],
  expression: ["Hushed", "Restrained", "Even", "Expressive", "Loud"],
  interpretation: ["Literal", "Close", "Loose", "Abstract", "Strange"],
  depth: ["Flat", "Shallow", "Carved", "Deep", "Sculpted"],
  scale: ["Fine", "Small", "Natural", "Large", "Macro"],
  light: ["Left", "Upper left", "Above", "Upper right", "Right"],
};
const stateOf = (k: ParamKey, x: number) => STATES[k][Math.min(4, Math.floor(x * 5))];

const tick = () => {
  try {
    navigator.vibrate?.(3);
  } catch {
    // Not available.
  }
};

export function ParamDial({ dir, k, value }: { dir: string; k: ParamKey; value: number }) {
  const el = useRef<HTMLDivElement>(null);
  const from = useRef(value);
  const [held, setHeld] = useState(false);
  const set = (x: number) => {
    const next = clamp(x);
    const now = store.current(dir)?.params[k] ?? value;
    if (stateOf(k, next) !== stateOf(k, now)) tick();
    store.draftWith(dir, { params: { [k]: next } });
  };
  const drag = useDrag({
    start: () => {
      from.current = store.current(dir)?.params[k] ?? value;
      setHeld(true);
    },
    move: (d) => d.moved && set(from.current + d.dx / (el.current!.offsetWidth - 56)),
    end: (d) => {
      setHeld(false);
      if (!d.moved) {
        const r = el.current!.getBoundingClientRect();
        set((d.x - r.left - 28) / (r.width - 56));
      }
      store.keepDraft("tweak");
    },
  });
  const key = (e: React.KeyboardEvent) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowUp" ? 0.05 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -0.05 : 0;
    if (!step) return;
    e.preventDefault();
    set(value + step);
    store.keepDraft("tweak");
  };
  return (
    <div
      ref={el} className={`dial${held ? " held" : ""}`} {...drag} onKeyDown={key}
      role="slider" tabIndex={0} aria-label={NAMES[k]} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)} aria-valuetext={stateOf(k, value)}
    >
      <motion.div className="dial-fill" initial={false} animate={{ width: `calc(54px + (100% - 54px) * ${value.toFixed(4)})` }} transition={held ? { duration: 0 } : SPRING}><i /></motion.div>
      <span className="dial-name">{NAMES[k]}</span>
      <span className="dial-state">{stateOf(k, value)}</span>
    </div>
  );
}

function SourceImage({ stage, id }: { stage: Stage | null; id: string }) {
  const version = isVersion(id) ? store.lib.version(store.doc, id) : undefined;
  const snap = useSnap(stage, version);
  const src = version ? snap : store.lib.get(id)?.thumb;
  return src ? <img src={src} alt="" draggable={false} /> : null;
}

// Blend: the track is made of the sources. Each holds a length equal to its
// influence, and the borders between them move.
export function BlendDial({ stage, dir, version }: { stage: Stage | null; dir: string; version: Version }) {
  const el = useRef<HTMLDivElement>(null);
  const grab = useRef<{ i: number; weights: number[] } | null>(null);
  const [held, setHeld] = useState(false);
  const { sources } = version;
  const write = (weights: number[]) => store.draftWith(dir, { sources: (store.current(dir) ?? version).sources.map((s, k) => ({ ...s, weight: weights[k] })) });
  const shift = (i: number, weights: number[], by: number) => {
    const room = weights[i] + weights[i + 1];
    const a = clamp(weights[i] + by, 0.04, room - 0.04);
    write(weights.map((w, k) => (k === i ? a : k === i + 1 ? room - a : w)));
  };
  const nearest = (x: number, weights: number[]) => {
    const r = el.current!.getBoundingClientRect();
    const at = (x - r.left) / r.width;
    let sum = 0;
    let best = 0;
    let bd = Infinity;
    for (let k = 0; k < weights.length - 1; k++) {
      sum += weights[k];
      if (Math.abs(sum - at) >= bd) continue;
      bd = Math.abs(sum - at);
      best = k;
    }
    return { i: best, off: at - weights.slice(0, best + 1).reduce((a, b) => a + b, 0) };
  };
  const drag = useDrag({
    start: (d) => {
      const weights = (store.current(dir) ?? version).sources.map((s) => s.weight);
      grab.current = { i: nearest(d.x, weights).i, weights };
      setHeld(true);
    },
    move: (d) => d.moved && grab.current && shift(grab.current.i, grab.current.weights, d.dx / el.current!.offsetWidth),
    end: (d) => {
      setHeld(false);
      const g = grab.current!;
      if (!d.moved) shift(g.i, g.weights, nearest(d.x, g.weights).off);
      store.keepDraft("blend");
    },
  });
  const key = (e: React.KeyboardEvent) => {
    const step = e.key === "ArrowRight" ? 0.05 : e.key === "ArrowLeft" ? -0.05 : 0;
    if (!step) return;
    e.preventDefault();
    shift(0, sources.map((s) => s.weight), step);
    store.keepDraft("blend");
  };
  let sum = 0;
  return (
    <div
      ref={el} className={`dial blend${held ? " held" : ""}`} {...drag} onKeyDown={key}
      role="slider" tabIndex={0} aria-label="Blend" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(sources[0].weight * 100)}
    >
      {sources.map((s, k) => {
        const start = sum;
        sum += s.weight;
        return (
          <motion.div
            key={s.ref} className="blend-part" initial={false} transition={held ? { duration: 0 } : SPRING}
            animate={{ left: `${start * 100}%`, width: `${s.weight * 100}%` }}
          >
            <span><SourceImage stage={stage} id={s.ref} /></span>
            {k > 0 && <i className="blend-grip" />}
          </motion.div>
        );
      })}
    </div>
  );
}

// Mix: every way to join these sources, already done. The pictures are the
// controls.
export function MixDial({ stage, dir, version }: { stage: Stage | null; dir: string; version: Version }) {
  const strip = useRef<HTMLDivElement>(null);
  const on = mainMix(version.mix);
  const { sources, params, treat, roles, seed } = version;
  const [order] = useState(() => {
    const best = store.mixOrder(sources.map((s) => s.ref));
    return [...best, ...MIXES.filter((m) => !best.includes(m))];
  });
  // Previews use the sliders as they are now, but not the leaning of a version,
  // so the ways to mix can be told apart.
  const previews = useMemo(
    () => order.map((m) => ({ m, v: { ...version, id: `v-mix-${m}`, mix: { [m]: 1 }, treat: {}, edits: {} } as Version })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [order, sources, params, treat, roles, seed]
  );
  return (
    <div className="mixes" ref={strip} role="radiogroup" aria-label="Mix">
      {previews.map(({ m, v }) => (
        <button key={m} role="radio" aria-checked={m === on} aria-label={MIX_WORDS[m].name} data-on={m === on || undefined} onClick={() => store.setMix(dir, m)}>
          <Preview stage={stage} version={v} />
          <span>{MIX_WORDS[m].name}</span>
        </button>
      ))}
    </div>
  );
}

function Preview({ stage, version }: { stage: Stage | null; version: Version }) {
  const src = useSnap(stage, version);
  const last = useRef<string | undefined>(undefined);
  if (src) last.current = src;
  return <i>{last.current && <img src={last.current} alt="" draggable={false} />}</i>;
}

const GIVES: Record<Role, string> = { form: "Form", matter: "Material", colour: "Colour", light: "Light" };

// Roles: which source gives what. A tap passes the role on to the next one.
export function RoleDial({ stage, dir, version }: { stage: Stage | null; dir: string; version: Version }) {
  const roles = store.lib.roles(store.doc, version);
  return (
    <div className="roles">
      {ROLES.map((r) => {
        const Draw = RoleMark[r];
        return (
          <button key={r} onClick={() => store.passRole(dir, r)} aria-label={`${GIVES[r]} from another source`}>
            <motion.i key={roles[r]} initial={{ rotateY: 80, opacity: 0.3 }} animate={{ rotateY: 0, opacity: 1 }} transition={SPRING}>
              <SourceImage stage={stage} id={roles[r]} />
            </motion.i>
            <span><Draw />{GIVES[r]}</span>
          </button>
        );
      })}
    </div>
  );
}

// The buttons show the value they control: circles that meet, a wave that grows.
export function DialGlyph({ k, version }: { k: DialKey; version: Version }) {
  const p = version.params;
  const line = { stroke: "currentColor", strokeWidth: 1.8, fill: "none", strokeLinecap: "round", strokeLinejoin: "round" } as const;
  let body: React.ReactNode;
  if (k === "mix") {
    body = (
      <>
        <rect x="4" y="4" width="16" height="16" rx="5" {...line} />
        <path d="M4.5 15c4-7 7 3 15-5v5a5 5 0 01-5 5H9.5a5 5 0 01-5-5z" fill="currentColor" />
      </>
    );
  } else if (k === "roles") {
    body = <path d="M5 8.5h11M13 5l3.5 3.5L13 12M19 15.5H8M11 12l-3.5 3.5L11 19" {...line} />;
  } else if (k === "depth") {
    const h = lerp(1, 8, p.depth);
    body = <path d={`M3 17h5l1.5-${h.toFixed(1)}h5L16 17h5`} {...line} />;
  } else if (k === "scale") {
    const r = lerp(1.3, 5, p.scale);
    const n = Math.max(1, Math.round(lerp(4, 1.6, p.scale)));
    const at = Array.from({ length: n }, (_, i) => 12 + (i - (n - 1) / 2) * (16 / n));
    body = <>{at.flatMap((x) => at.map((y) => <circle key={`${x}${y}`} cx={x} cy={y} r={r} fill="currentColor" />))}</>;
  } else if (k === "light") {
    const a = Math.PI + Math.PI * p.light;
    body = (
      <>
        <circle cx="12" cy="14" r="5.5" {...line} />
        <circle cx={12 + Math.cos(a) * 9} cy={14 + Math.sin(a) * 9} r="2.2" fill="currentColor" />
      </>
    );
  } else if (k === "blend") {
    const x = 4 + 16 * version.sources[0].weight;
    body = (
      <>
        <clipPath id="blend-cut"><rect x="0" y="0" width={x} height="24" /></clipPath>
        <circle cx="12" cy="12" r="8" fill="currentColor" clipPath="url(#blend-cut)" />
        <circle cx="12" cy="12" r="8" {...line} />
      </>
    );
  } else if (k === "cohesion") {
    const d = lerp(6.4, 0, p.cohesion);
    body = (
      <>
        <circle cx={12 - d} cy="12" r={5.4} {...line} />
        <circle cx={12 + d} cy="12" r={5.4} {...line} />
      </>
    );
  } else if (k === "contrast") {
    body = (
      <>
        <path d="M12 4a8 8 0 010 16z" fill="currentColor" opacity={lerp(0.06, 1, p.contrast)} />
        <circle cx="12" cy="12" r="8" {...line} />
      </>
    );
  } else if (k === "expression") {
    const a = lerp(0.4, 8, p.expression);
    const pts = Array.from({ length: 33 }, (_, i) => `${(3 + (i / 32) * 18).toFixed(2)} ${(12 + Math.sin((i / 32) * Math.PI * 4) * a).toFixed(2)}`);
    body = <path d={"M" + pts.join("L")} {...line} />;
  } else {
    // A square that loses its shape.
    const v = p.interpretation;
    const pts = Array.from({ length: 48 }, (_, i) => {
      const t = (i / 48) * Math.PI * 2;
      const c = Math.cos(t);
      const s = Math.sin(t);
      const square = 1 / Math.max(Math.abs(c), Math.abs(s));
      const r = 7 * lerp(Math.min(square, 1.22), 1 + 0.28 * Math.sin(t * 3 + 0.6) + 0.12 * Math.sin(t * 5), v);
      return `${(12 + c * r).toFixed(2)} ${(12 + s * r).toFixed(2)}`;
    });
    body = <path d={"M" + pts.join("L") + "Z"} {...line} />;
  }
  return <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden>{body}</svg>;
}
