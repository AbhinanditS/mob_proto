"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { AnimatePresence, motion } from "motion/react";
import { Stage } from "./engine/stage";
import { loadTune } from "./engine/tune";
import { session } from "./session";
import { store } from "./store";
import { sheetOf } from "./synth";
import { writeVersion } from "./writer";
import { Dock } from "./ui/Dock";
import { useAbilities, useSession, useStore } from "./ui/hooks";
import { Icon } from "./ui/icons";
import { MorphText, SPRING } from "./ui/Morph";
import { Sheet } from "./ui/Sheet";
import { closeStudy, openStudy, StudyView, useStudies } from "./ui/Study";
import { studies } from "./study";
import { PIECES, render } from "./apply/pieces";
import { kitFor, Uses } from "./ui/Uses";

const Tune = dynamic(() => import("./Tune"), { ssr: false });

const POSTER_AT = 0.1; // frame 0 of a video is often black
const MAX_STORED = 1400; // px, long side of a saved upload

async function toBlob(source: CanvasImageSource, w: number, h: number): Promise<{ blob: Blob; w: number; h: number }> {
  const s = Math.min(1, MAX_STORED / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w * s));
  c.height = Math.max(1, Math.round(h * s));
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, c.width, c.height);
  const blob = await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("Image could not be saved"))), "image/jpeg", 0.9));
  return { blob, w: c.width, h: c.height };
}

// One frame stands for a video in similarity and synthesis; the video itself
// plays when it is opened.
async function posterOf(file: File) {
  const video = document.createElement("video");
  video.src = URL.createObjectURL(file);
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  await new Promise<void>((ok, no) => {
    video.onloadeddata = () => ok();
    video.onerror = () => no(new Error("Video could not be read"));
  });
  await new Promise<void>((ok, no) => {
    video.onseeked = () => ok();
    video.onerror = () => no(new Error("Video could not be read"));
    video.currentTime = (video.duration || 0) * POSTER_AT;
  });
  const out = await toBlob(video, video.videoWidth, video.videoHeight);
  URL.revokeObjectURL(video.src);
  return out;
}

export default function Home() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const inset = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState<Stage | null>(null);
  const [failed, setFailed] = useState("");
  const [menu, setMenu] = useState(false);
  const s = useSession();
  const st = useStore();
  const can = useAbilities();
  const list = useStudies();

  useEffect(() => {
    let made: Stage | null = null;
    let live = true;
    loadTune();
    store.load().then(() => {
      void studies.load();
      if (!live || !canvas.current) return;
      try {
        made = new Stage(canvas.current);
      } catch (err) {
        return setFailed(err instanceof Error ? err.message : "The canvas did not start");
      }
      const css = getComputedStyle(inset.current!);
      made.safeTop = parseFloat(css.paddingTop) || 0;
      made.safeBottom = parseFloat(css.paddingBottom) || 0;
      setStage(made);
      studies.snap = (v, size) => made!.specimens.snapshot(v, size);
      if (process.env.NODE_ENV !== "production" || location.search.includes("debug")) Object.assign(window, { river: { stage: made, store, session, studies, PIECES, render, kitFor } });
      // A first visit opens on the images; a return opens on the work.
      if (!store.restored) session.set({ sheet: "half", kind: "tray", pattern: "spiral" });
      else made.frameAll(true);
    });
    const resize = () => made?.resize();
    const hide = () => {
      if (document.visibilityState !== "hidden") return;
      store.flush();
      studies.flush();
    };
    // iOS Safari zooms the page on pinch even with touch-action set.
    const block = (e: Event) => e.preventDefault();
    // Keep the dock above the on-screen keyboard.
    const view = window.visualViewport;
    const keyboard = () => {
      const covered = view ? Math.max(0, window.innerHeight - view.height - view.offsetTop) : 0;
      document.documentElement.style.setProperty("--keyboard", `${covered}px`);
      if (covered === 0 && window.scrollY) window.scrollTo(0, 0);
    };
    view?.addEventListener("resize", keyboard);
    view?.addEventListener("scroll", keyboard);
    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", hide);
    document.addEventListener("gesturestart", block);
    return () => {
      live = false;
      view?.removeEventListener("resize", keyboard);
      view?.removeEventListener("scroll", keyboard);
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", hide);
      document.removeEventListener("gesturestart", block);
      made?.dispose();
    };
  }, []);

  // Pressing images together opens options when there is a model to draw them.
  useEffect(() => {
    if (!stage) return;
    stage.onFuse = (ids) => {
      if (!can.picture) return false;
      const refs = ids.flatMap((id) => store.object(id) ?? []).map((o) => store.refOf(o));
      setTimeout(() => openStudy(refs), 260);
      return true;
    };
  }, [stage, can.picture]);

  // ---- adding images and videos -------------------------------------------------

  const ingest = useCallback(async (files: File[]) => {
    const media = files.filter((f) => f.type.startsWith("image/") || f.type.startsWith("video/"));
    if (media.length === 0 || !stage) return;
    const ids: string[] = [];
    for (const f of media) {
      try {
        if (f.type.startsWith("video/")) {
          const p = await posterOf(f);
          ids.push(await store.addUpload({ ...p, video: f }));
        } else {
          const bitmap = await createImageBitmap(f);
          const p = await toBlob(bitmap, bitmap.width, bitmap.height);
          bitmap.close();
          ids.push(await store.addUpload(p));
        }
        const id = ids[ids.length - 1];
        const spot = stage.freeSpot(150, store.aspect(id));
        store.place(id, spot.x, spot.y);
      } catch (err) {
        console.error("Not added:", f.name, err);
        session.set({ status: "One file could not be read" });
      }
    }
    if (session.state.sheet === "closed") stage.frameAll();
    // The images can be used at once. The vision models read them behind that.
    let k = 0;
    for (const id of ids) {
      session.set({ status: `Reading ${++k} of ${ids.length}` });
      try {
        await store.readUpload(id);
      } catch (err) {
        console.error("Vision models failed:", err);
        return session.set({ status: "Images added, not read" });
      }
    }
    session.set({ status: null });
  }, [stage]);

  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.files ?? []);
      if (files.length) ingest(files);
    };
    window.addEventListener("paste", paste);
    return () => window.removeEventListener("paste", paste);
  }, [ingest]);

  // ---- keyboard -------------------------------------------------------------------

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea, [role=slider]")) return;
      const { selection, focus, buds, sheet, use, study, large } = session.state;
      if (study) {
        if (e.key === "Escape") {
          if (large) session.set({ large: null });
          else void closeStudy(stage);
        }
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) store.redo();
        else store.undo();
      } else if (e.key === "Escape") {
        if (focus) session.set({ focus: null });
        else if (use) session.set(sheet === "closed" ? { use: null } : { sheet: "closed" });
        else if (buds) session.set({ buds: null });
        else if (sheet !== "closed") session.set({ sheet: "closed" });
        else session.select([]);
      } else if ((e.key === "Backspace" || e.key === "Delete") && selection.length) {
        store.remove(selection);
        session.select([]);
      } else if (e.key === "Enter" && selection.length > 1) openStudy(selection.flatMap((id) => store.object(id) ?? []).map((o) => store.refOf(o)));
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [stage]);

  // ---- writing model ----------------------------------------------------------------

  const chosen = s.selection.length === 1 ? st.object(s.selection[0]) : undefined;
  const version = chosen?.kind === "direction" && !st.draft && !s.peek ? st.current(chosen.ref) : undefined;
  const versionId = version && !version.words ? version.id : null;
  const stamp = version?.t;
  useEffect(() => {
    if (!can.write || !versionId || !stage) return;
    const stop = new AbortController();
    const t = setTimeout(() => {
      const v = store.lib.version(store.doc, versionId);
      if (v) writeVersion(v, (x, size) => stage.specimens.snapshot(x, size), stop.signal).catch((err) => !stop.signal.aborted && console.warn("Text from the device is kept:", err));
    }, 800);
    return () => {
      clearTimeout(t);
      stop.abort();
    };
  }, [can.write, versionId, stamp, stage]);

  // Selected objects can vanish through undo.
  useEffect(() => {
    const ids = new Set(st.table.objects.map((o) => o.id));
    const keep = s.selection.filter((id) => ids.has(id));
    if (keep.length !== s.selection.length) session.set({ selection: keep, buds: keep.length === 1 ? s.buds : null });
    if (s.focus && !ids.has(s.focus)) session.set({ focus: null });
    if (s.use && !ids.has(s.use)) session.set({ use: null });
  });

  useEffect(() => {
    if (!s.status || /^(Reading|Loading|Searching)/.test(s.status)) return;
    const t = setTimeout(() => session.set({ status: null }), 3200);
    return () => clearTimeout(t);
  }, [s.status]);

  const using = s.use ? st.table.objects.find((o) => o.id === s.use && o.kind === "direction") : undefined;
  const directions = st.table.objects.filter((o) => o.kind === "direction");
  const study = list.get(s.study);
  const deep = !!s.focus || !!s.use || !!study;
  const act = (fn: () => void) => {
    setMenu(false);
    fn();
  };

  return (
    <div
      className="app"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        ingest(Array.from(e.dataTransfer.files));
      }}
    >
      <canvas ref={canvas} className="stage" aria-label="Table" />
      {failed && <p className="failed">{failed}</p>}

      {/* Names follow their tiles; the stage moves these elements. */}
      <div className="captions">
        {directions.map((o) => {
          const v = st.current(o.ref);
          if (!v) return null;
          const shown = s.peek?.dir === o.ref ? (st.direction(o.ref)?.versions.find((x) => x.id === s.peek!.version) ?? v) : v;
          return (
            <button
              key={o.id} ref={stage?.mark(o.id)} className="caption" data-quiet={s.buds === o.id || undefined}
              onClick={() => session.set({ selection: [o.id], buds: null, kind: "detail", sheet: "half" })}
            >
              <MorphText text={sheetOf(st.lib.reading(st.doc, shown), shown).name} />
            </button>
          );
        })}
      </div>

      <svg className="lasso" aria-hidden><path ref={(el) => void (stage && (stage.hooks.lasso = el))} /></svg>
      <div className="fuse" ref={(el) => void (stage && (stage.hooks.fuse = el))} aria-hidden>
        <svg viewBox="0 0 44 44"><circle cx="22" cy="22" r="19" /><circle className="run" cx="22" cy="22" r="19" pathLength={1} /></svg>
      </div>

      {stage && using && <Uses key={using.id} stage={stage} objectId={using.id} dir={using.ref} />}
      <Sheet stage={stage} />
      <AnimatePresence>{stage && study && <StudyView key={study.id} stage={stage} study={study} />}</AnimatePresence>

      <header className="top" ref={inset}>
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.button
            key={deep ? "close" : "tables"} className="round float" aria-label={deep ? "Close" : "Tables"}
            initial={{ opacity: 0, scale: 0.7, rotate: deep ? -45 : 0 }} animate={{ opacity: 1, scale: 1, rotate: 0 }} exit={{ opacity: 0, scale: 0.7 }} transition={SPRING}
            onClick={() => (s.large ? session.set({ large: null }) : study ? void closeStudy(stage) : deep ? session.set({ focus: null, use: null, sheet: "closed" }) : session.set({ kind: "tables", sheet: s.sheet !== "closed" && s.kind === "tables" ? "closed" : "half", selection: [], buds: null }))}
          >
            {deep ? <Icon.close /> : <Icon.tables />}
          </motion.button>
        </AnimatePresence>
        <AnimatePresence>
          {s.status && s.sheet === "closed" && (
            <motion.span className="status" role="status" initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={SPRING}>{s.status}</motion.span>
          )}
        </AnimatePresence>
        {!study && <div className="pair float">
          <button aria-label="Undo" disabled={!st.canUndo} onClick={() => store.undo()}><Icon.undo /></button>
          <button aria-label="More" aria-expanded={menu} onClick={() => setMenu(!menu)}><Icon.more /></button>
        </div>}
        <AnimatePresence>
          {menu && (
            <>
              <div className="away" onPointerDown={() => setMenu(false)} />
              <motion.div className="menu" initial={{ opacity: 0, scale: 0.86 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.92, transition: { duration: 0.1 } }} transition={SPRING}>
                <button onClick={() => act(() => stage?.frameAll())}>Show all</button>
                <button onClick={() => act(() => session.set({ tuning: !s.tuning }))}>{s.tuning ? "Close DialKit" : "Tune with DialKit"}</button>
                <button onClick={() => act(() => store.forgetTaste())}>Forget taste</button>
              </motion.div>
            </>
          )}
        </AnimatePresence>
      </header>

      <Dock stage={stage} onAdd={() => file.current?.click()} />

      <input
        ref={file} type="file" accept="image/*,video/*" multiple hidden
        onChange={(e) => {
          ingest(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />
      {s.tuning && <Tune stage={stage} />}

      {/* The canvas has no elements to focus, so the objects are listed here for
          keyboards and screen readers. */}
      <ul className="sr" aria-label="Objects on the table">
        {st.table.objects.map((o) => {
          const v = o.kind === "direction" ? st.current(o.ref) : undefined;
          const name = v ? sheetOf(st.lib.reading(st.doc, v), v).name : st.lib.get(o.ref)?.tags.join(", ") || "Image";
          const on = s.selection.includes(o.id);
          return (
            <li key={o.id}>
              <button data-object={o.id} aria-pressed={on} onClick={() => session.select(on ? s.selection.filter((x) => x !== o.id) : [...s.selection, o.id])}>{name}</button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
