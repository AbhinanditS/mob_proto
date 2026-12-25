import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Stage } from "../engine/stage";
import { session, type SessionState } from "../session";
import { store } from "../store";
import { writerAbilities, type Abilities } from "../writer";
import type { Version } from "../types";

const zero = () => 0;

export function useStore() {
  useSyncExternalStore(store.subscribe, store.snapshot, zero);
  return store;
}

export function useSession(): SessionState {
  return useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
}

export function useAbilities(): Abilities {
  const [a, set] = useState<Abilities>({ write: false, picture: false, known: false });
  useEffect(() => void writerAbilities().then(set), []);
  return a;
}

// Small pictures of versions. Made a few at a time between frames, because
// reading pixels back from the GPU is slow.
const snaps = new Map<string, string>();
const waiting = new Map<string, Version>();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;

const snapKey = (v: Version) => `${v.id}|${JSON.stringify([v.params, v.sources, v.mix, v.roles])}`;

function work(stage: Stage) {
  timer = null;
  const next = waiting.entries().next().value;
  if (!next) return;
  waiting.delete(next[0]);
  snaps.set(next[0], stage.specimens.snapshot(next[1]));
  for (const fn of listeners) fn();
  if (waiting.size) timer = setTimeout(() => work(stage), 8);
}

export function useSnap(stage: Stage | null, v: Version | undefined): string | undefined {
  const [, bump] = useState(0);
  const key = v ? snapKey(v) : "";
  useEffect(() => {
    if (!stage || !v || snaps.has(key)) return;
    const fn = () => snaps.has(key) && bump((n) => n + 1);
    listeners.add(fn);
    waiting.set(key, v);
    timer ??= setTimeout(() => work(stage), 60);
    return () => {
      listeners.delete(fn);
      waiting.delete(key);
    };
  }, [stage, v, key]);
  return snaps.get(key);
}

export interface DragInfo {
  dx: number;
  dy: number;
  x: number;
  y: number;
  vx: number; // px per second
  vy: number;
  moved: boolean;
}

// Pointer drag for DOM controls: capture, a small dead zone, and speed at the end.
export function useDrag(h: { start?: (d: DragInfo) => void; move?: (d: DragInfo) => void; end?: (d: DragInfo) => void }) {
  const ref = useRef(h);
  ref.current = h;
  const at = useRef<(DragInfo & { sx: number; sy: number; t: number }) | null>(null);
  const read = (e: React.PointerEvent) => {
    const a = at.current!;
    const now = performance.now();
    const dt = Math.max(1, now - a.t) / 1000;
    const vx = (e.clientX - a.x) / dt;
    const vy = (e.clientY - a.y) / dt;
    a.vx = a.vx * 0.5 + vx * 0.5;
    a.vy = a.vy * 0.5 + vy * 0.5;
    a.x = e.clientX;
    a.y = e.clientY;
    a.t = now;
    a.dx = a.x - a.sx;
    a.dy = a.y - a.sy;
    if (!a.moved && Math.hypot(a.dx, a.dy) > 4) a.moved = true;
    return a;
  };
  return {
    onPointerDown: useCallback((e: React.PointerEvent) => {
      if (e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      at.current = { sx: e.clientX, sy: e.clientY, x: e.clientX, y: e.clientY, dx: 0, dy: 0, vx: 0, vy: 0, t: performance.now(), moved: false };
      ref.current.start?.(at.current);
    }, []),
    onPointerMove: useCallback((e: React.PointerEvent) => {
      if (at.current) ref.current.move?.(read(e));
    }, []),
    onPointerUp: useCallback((e: React.PointerEvent) => {
      if (!at.current) return;
      const a = at.current;
      if (performance.now() - a.t > 90) a.vx = a.vy = 0; // held still before letting go
      a.x = e.clientX;
      a.y = e.clientY;
      at.current = null;
      ref.current.end?.(a);
    }, []),
    onPointerCancel: useCallback(() => {
      const a = at.current;
      at.current = null;
      if (a) ref.current.end?.({ ...a, vx: 0, vy: 0 });
    }, []),
  };
}
