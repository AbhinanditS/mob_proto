// Every number that shapes how the app feels, in one place. DialKit edits this
// object live (src/app/Tune.tsx); the values are kept on the device.

export const DEFAULTS = {
  motion: {
    object: { stiffness: 300, damping: 0.8 },
    morph: { stiffness: 190, damping: 0.86 },
    camera: { stiffness: 120, damping: 1 },
    sheet: { stiffness: 320, damping: 0.94 },
    tilt: 0.5,
    lift: 1.05,
  },
  links: { reach: 16, stretch: 72, softness: 30, hold: 520 },
  material: { warp: 1, edge: 1, grain: 1 },
  table: { pebbles: 1, tint: 0.5 },
};
export type Tune = typeof DEFAULTS;

const KEY = "river:tune";

type Partialish = { [K in keyof Tune]?: Partial<Tune[K]> };

function merge(over: Partialish): Tune {
  const out = structuredClone(DEFAULTS) as Tune;
  for (const k of Object.keys(out) as (keyof Tune)[]) Object.assign(out[k], over[k] ?? {});
  return out;
}

export const tune: Tune = structuredClone(DEFAULTS);

export function loadTune() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) Object.assign(tune, merge(JSON.parse(raw)));
  } catch {
    // Storage is blocked: keep the defaults.
  }
}

export function setTune(next: Partialish) {
  Object.assign(tune, merge(next));
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // The values still apply until the page closes.
  }
}
