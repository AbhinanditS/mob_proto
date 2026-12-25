// What the interface is doing right now. Not saved, not undoable. The stage and
// the React controls both read and write it.

import type { PatternKey } from "./engine/patterns";
import type { ParamKey } from "./types";

export type Dial = "mix" | "roles" | "blend" | ParamKey;
export type SheetKind = "tray" | "detail" | "tables" | "take";

export interface SessionState {
  selection: string[]; // object ids
  sheet: "closed" | "half" | "full";
  kind: SheetKind;
  pattern: PatternKey;
  near: string | null; // the tray is ordered by likeness to this reference
  query: { text: string; order: number[] } | null;
  focus: string | null; // object opened large
  buds: string | null; // direction with its versions spread out
  use: string | null; // direction shown on real pieces
  piece: string; // the piece in the middle
  study: string | null; // options on show for a set of images
  large: string | null; // the option opened large
  dial: Dial;
  dragging: boolean;
  over: "bin" | null; // the held object is over the bin
  peek: { dir: string; version: string } | null; // a version shown while scrubbing
  status: string | null;
  tuning: boolean;
}

class Session {
  state: SessionState = {
    selection: [], sheet: "closed", kind: "tray", pattern: "spiral", near: null, query: null, focus: null, buds: null, use: null, piece: "poster", study: null, large: null,
    dial: "mix", dragging: false, over: null, peek: null, status: null, tuning: false,
  };
  private listeners = new Set<() => void>();

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  snapshot = () => this.state;

  set(change: Partial<SessionState>) {
    const keys = Object.keys(change) as (keyof SessionState)[];
    if (keys.every((k) => Object.is(this.state[k], change[k]))) return;
    this.state = { ...this.state, ...change };
    for (const fn of this.listeners) fn();
  }

  select(ids: string[]) {
    this.set({ use: null, selection: ids, ...(ids.length === 1 && ids[0] === this.state.buds ? {} : { buds: null }) });
  }
}

export const session = new Session();
