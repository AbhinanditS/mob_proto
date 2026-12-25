"use client";

// The direction at work. The tile opens into real pieces that can be swiped
// through; the sliders stay in reach and every piece follows them live.

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { ready } from "../apply/fonts";
import { PIECES, render, subjectBox, type Art, type Kit, type Piece } from "../apply/pieces";
import type { Stage } from "../engine/stage";
import { session } from "../session";
import { store } from "../store";
import { sheetOf } from "../synth";
import { systemOf, type System } from "../system";
import type { Version } from "../types";
import { useStore } from "./hooks";
import { SOFT } from "./Morph";

const LIVE = 256; // px of the art while a slider moves
const REST = 1024;

export function systemFor(v: Version): System {
  const reading = store.lib.reading(store.doc, v);
  return systemOf(reading, v.params, v.treat, sheetOf(reading, v).facets.type);
}

let lastArt: { key: string; art: Art } | null = null;

// The last art is kept: new words on the pieces do not need new pictures.
export function makeArt(stage: Stage, v: Version, size: number): Art {
  const key = JSON.stringify([size, v.sources, v.params, v.treat, v.mix, v.roles, v.seed, store.lib.colourRev]);
  if (lastArt?.key !== key) lastArt = { key, art: drawArt(stage, v, size) };
  return lastArt.art;
}

function drawArt(stage: Stage, v: Version, size: number): Art {
  const subject = stage.specimens.canvas(v, size, "subject");
  const { box, share, light } = subjectBox(subject);
  // A silhouette can stand alone when it is neither a speck nor the whole frame.
  const mix = v.mix;
  const cut = Math.max(mix.press ?? 0, mix.wear ?? 0, mix.window ?? 0, mix.ink ?? 0) > 0.5;
  const clarity = store.lib.lookOf(store.lib.roles(store.doc, v).form).clarity;
  return {
    subject, box, light, tile: stage.specimens.canvas(v, size), matter: stage.specimens.canvas(v, size, "matter"),
    clear: cut && clarity > 0.45 && share > 0.03 && share < 0.62 && box.w < 0.985 && box.h < 0.985,
  };
}

export function kitFor(stage: Stage, dir: string, v: Version, size: number, bare = false): Kit {
  const reading = store.lib.reading(store.doc, v);
  const text = sheetOf(reading, v);
  return {
    s: systemFor(v), art: makeArt(stage, v, size), bare,
    words: { title: store.direction(dir)?.title ?? text.name, line: text.description, traits: reading.traits },
  };
}

export function Uses({ stage, objectId, dir }: { stage: Stage; objectId: string; dir: string }) {
  const st = useStore();
  const v = st.current(dir);
  const wrap = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<{ w: number; h: number } | null>(null);
  const [from] = useState(() => stage.screenRect(objectId));
  const kit = useRef<Kit | null>(null);
  const canvases = useRef(new Map<string, HTMLCanvasElement>());
  const visible = useRef(0);
  const frame = useRef(0);

  useLayoutEffect(() => {
    const read = () => {
      const top = stage.safeTop + 68;
      const h = window.innerHeight - top - stage.dockInset - 6;
      setRoom((r) => (r && r.w === window.innerWidth && Math.abs(r.h - h) < 2 ? r : { w: window.innerWidth, h }));
    };
    read();
    const t = setInterval(read, 250); // the dock changes height with its content
    window.addEventListener("resize", read);
    return () => {
      clearInterval(t);
      window.removeEventListener("resize", read);
    };
  }, [stage]);

  const paint = (all: boolean) => {
    if (!kit.current) return;
    const near = all ? 2 : 0;
    PIECES.forEach((p, i) => {
      if (Math.abs(i - visible.current) > near) return;
      const c = canvases.current.get(p.key);
      if (c) render(p, kit.current!, c, (c.clientWidth / p.w) * Math.min(window.devicePixelRatio || 1, 2.5));
    });
  };

  // While a slider moves: small art, only the piece in the middle. At rest:
  // large art for the neighbours too.
  const held = st.draft?.dir === dir;
  const title = st.direction(dir)?.title;
  useEffect(() => {
    if (!v || !room) return;
    cancelAnimationFrame(frame.current);
    let live = true;
    const quick = () => {
      kit.current = kitFor(stage, dir, v, LIVE);
      paint(false);
    };
    if (held) {
      frame.current = requestAnimationFrame(quick);
      return;
    }
    if (!kit.current) frame.current = requestAnimationFrame(quick);
    const t = setTimeout(async () => {
      const s = systemFor(v);
      await ready([s.type.display, s.type.text], s.type.weight);
      if (!live) return;
      kit.current = kitFor(stage, dir, v, REST);
      paint(true);
    }, 90);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [v, held, room, title, dir, stage]);

  if (!v || !room) return null;
  const fit = (p: Piece) => {
    const k = Math.min((room.w - 64) / p.w, room.h / p.h, 1.1);
    return { w: p.w * k, h: p.h * k, k };
  };
  const first = fit(PIECES[0]);
  return (
    <div
      className="uses" ref={wrap} style={{ top: stage.safeTop + 68, height: room.h }}
      onScroll={(e) => {
        const el = e.currentTarget;
        const mid = el.scrollLeft + el.clientWidth / 2;
        const list = [...el.querySelectorAll<HTMLElement>(".piece")];
        const at = list.reduce((a, q, i) => (Math.abs(q.offsetLeft + q.offsetWidth / 2 - mid) < Math.abs(list[a].offsetLeft + list[a].offsetWidth / 2 - mid) ? i : a), 0);
        if (at === visible.current) return;
        visible.current = at;
        session.set({ piece: PIECES[at].key });
        paint(true);
      }}
    >
      {PIECES.map((p, i) => {
        const { w, h, k } = fit(p);
        return (
          <motion.div
            key={p.key} className="piece" aria-label={p.name} role="img" style={{ width: w, height: h, borderRadius: p.radius * k }}
            // The first piece grows out of the tile it is made from.
            initial={i === 0 && from ? { x: from.x - room.w / 2, y: from.y - stage.safeTop - 68 - room.h / 2, scale: from.w / first.w, opacity: 0.2 } : { x: 90, opacity: 0 }}
            animate={{ x: 0, y: 0, scale: 1, opacity: 1 }} transition={{ ...SOFT, delay: i === 0 ? 0 : Math.min(i, 2) * 0.04 }}
          >
            <canvas ref={(el) => void (el ? canvases.current.set(p.key, el) : canvases.current.delete(p.key))} />
          </motion.div>
        );
      })}
    </div>
  );
}
