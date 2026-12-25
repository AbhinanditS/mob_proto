// A small design system read from a direction: colour roles with checked
// contrast, type, corners, density. The tile, the pieces and the exports all
// use it, so what you see on the table is what you take away.

import { chroma, colourName, hex, labToRgb, type Lab, type Swatch } from "./colour";
import { TERMS } from "./lexicon";
import type { Reading } from "./synth";
import { clamp, lerp, type Params, type Treatment } from "./types";

export interface ColourRoles {
  ground: Lab;
  surface: Lab;
  ink: Lab;
  muted: Lab;
  line: Lab;
  accent: Lab;
  onAccent: Lab;
  second: Lab;
  dark: boolean;
}

const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
export function luminance(lab: Lab): number {
  const [r, g, b] = labToRgb(lab).map((c) => linear(c / 255));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
// WCAG contrast ratio.
export function contrast(a: Lab, b: Lab): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const withL = (c: Lab, L: number, maxChroma = Infinity): Lab => {
  const k = Math.min(1, maxChroma / Math.max(1e-6, chroma(c)));
  return [L, c[1] * k, c[2] * k];
};
const mix = (a: Lab, b: Lab, t: number): Lab => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

// Move the lightness of a colour until it stands out enough from another.
function until(c: Lab, against: Lab, ratio: number, up: boolean): Lab {
  let out = c;
  for (let k = 0; k < 60 && contrast(out, against) < ratio; k++) {
    const L = clamp(out[0] + (up ? 0.02 : -0.02), 0, 1);
    // Very light and very dark colours cannot hold much chroma.
    out = withL(out, L, 0.28 * Math.min(1, 4 * Math.min(L, 1.02 - L)));
  }
  return out;
}

const vivid = (s: Swatch) => chroma(s.lab) * Math.sqrt(Math.max(0.02, s.share));

export function colourRoles(palette: Swatch[], params: Params, treat: Treatment): ColourRoles {
  const list = palette.length ? palette : [{ lab: [0.9, 0, 0] as Lab, share: 1 }];
  const mean = list.reduce((s, x) => s + x.lab[0] * x.share, 0) / list.reduce((s, x) => s + x.share, 0);
  const dark = mean - 0.5 * ((treat.dark ?? 0) + 0.8 * (treat.luxe ?? 0)) + 0.4 * (treat.soft ?? 0) < 0.4;
  const e = params.expression;
  const byL = list.slice().sort((a, b) => b.lab[0] - a.lab[0]);
  const light = byL.find((s) => s.share > 0.05) ?? byL[0];
  const deep = byL.slice().reverse().find((s) => s.share > 0.05) ?? byL[byL.length - 1];
  const ground: Lab = dark
    ? withL(deep.lab, clamp(deep.lab[0], 0.13, 0.24), 0.03 + 0.05 * e)
    : withL(light.lab, Math.max(light.lab[0], 0.945 - 0.07 * e), 0.018 + 0.05 * e);
  const surface: Lab = dark ? withL(ground, ground[0] + 0.055) : withL(ground, Math.min(0.995, ground[0] + 0.035), 0.012);
  const ink = until(withL((dark ? light : deep).lab, dark ? 0.95 : 0.2, dark ? 0.03 : 0.05), ground, 9, dark);

  const bright = list.slice().sort((a, b) => vivid(b) - vivid(a));
  let accent = chroma(bright[0].lab) > 0.035 ? bright[0].lab : ink;
  accent = until(accent, ground, 3, dark);
  const white: Lab = [1, 0, 0];
  const black: Lab = withL(ink, 0.16, 0.03);
  let onAccent = contrast(white, accent) >= contrast(black, accent) ? white : black;
  if (contrast(onAccent, accent) < 4.5) {
    // Neither works yet: darken for white text, or lighten for dark text.
    accent = until(accent, onAccent, 4.5, onAccent !== white);
    if (contrast(accent, ground) < 3) {
      accent = until(bright[0].lab, ground, 4.5, dark);
      onAccent = contrast(white, accent) >= contrast(black, accent) ? white : black;
    }
  }
  const second = bright[1] ? until(bright[1].lab, ground, 1.6, dark) : mix(accent, ground, 0.5);
  let muted = mix(ink, ground, 0.45);
  for (let k = 0; k < 20 && contrast(muted, surface) < 4.6; k++) muted = mix(muted, ink, 0.12);
  for (let k = 0; k < 20 && contrast(muted, ground) < 4.6; k++) muted = mix(muted, ink, 0.12);
  return { ground, surface, ink, muted, line: mix(ground, ink, dark ? 0.2 : 0.13), accent, onAccent, second, dark };
}

// ---- type -------------------------------------------------------------------------

export type FontKey =
  | "grotesk" | "condensed" | "mono" | "pixel" | "didone" | "script" | "gothic" | "dots" | "wide" | "hand" | "round" | "heavy" | "mincho";

export interface TypeChoice {
  display: FontKey;
  text: FontKey;
  weight: number;
  tracking: number; // em
  upper: boolean;
  leading: number;
  scale: number; // how large headlines are compared with a neutral layout
}

const TYPE: Record<string, TypeChoice> = {
  "neo-grotesque sans type": { display: "grotesk", text: "grotesk", weight: 600, tracking: -0.04, upper: false, leading: 0.98, scale: 1 },
  "bold condensed type": { display: "condensed", text: "grotesk", weight: 400, tracking: -0.01, upper: true, leading: 0.92, scale: 1.35 },
  "monospaced type": { display: "mono", text: "mono", weight: 500, tracking: -0.05, upper: false, leading: 1.08, scale: 0.8 },
  "pixel type": { display: "pixel", text: "mono", weight: 400, tracking: -0.02, upper: true, leading: 1.02, scale: 0.86 },
  "high-contrast serif type": { display: "didone", text: "grotesk", weight: 500, tracking: -0.03, upper: false, leading: 0.98, scale: 1.08 },
  "script lettering": { display: "script", text: "grotesk", weight: 400, tracking: 0, upper: false, leading: 0.95, scale: 1.4 },
  "blackletter": { display: "gothic", text: "grotesk", weight: 700, tracking: 0, upper: false, leading: 0.95, scale: 1.15 },
  "dot matrix numerals": { display: "dots", text: "mono", weight: 800, tracking: -0.04, upper: true, leading: 0.98, scale: 1 },
  "tiny technical labels": { display: "grotesk", text: "mono", weight: 500, tracking: -0.03, upper: false, leading: 1.02, scale: 0.72 },
  "oversized letters": { display: "heavy", text: "grotesk", weight: 400, tracking: -0.05, upper: false, leading: 0.9, scale: 1.4 },
  "hand lettering": { display: "hand", text: "grotesk", weight: 600, tracking: -0.01, upper: false, leading: 0.9, scale: 1.25 },
  "rounded sans type": { display: "round", text: "round", weight: 800, tracking: -0.03, upper: false, leading: 1, scale: 1 },
  "chrome 3D letters": { display: "wide", text: "grotesk", weight: 400, tracking: -0.02, upper: true, leading: 1.08, scale: 0.72 },
  "Japanese characters": { display: "mincho", text: "grotesk", weight: 600, tracking: -0.01, upper: false, leading: 1.04, scale: 0.95 },
  "no text at all": { display: "grotesk", text: "grotesk", weight: 400, tracking: -0.035, upper: false, leading: 1.02, scale: 0.82 },
};

export interface System {
  colours: ColourRoles;
  type: TypeChoice;
  radius: number; // px at phone size
  density: number; // 0 open … 1 dense
  relief: number; // 0 flat … 1 raised
}

const Z = (z: Float32Array, label: string) => z[TERMS.findIndex((t) => t.label === label)] ?? 0;

export function systemOf(reading: Reading, params: Params, treat: Treatment, typeWords?: string): System {
  const z = reading.z;
  const wanted = (typeWords ?? reading.facets.type.join(", ")).toLowerCase();
  const key = Object.keys(TYPE).find((k) => wanted.includes(k.toLowerCase())) ?? "neo-grotesque sans type";
  const round = Z(z, "rounded corners") + Z(z, "soft blobs") + 0.6 * Z(z, "organic curves") - Z(z, "sharp angles") - 0.8 * Z(z, "modular grid") - 0.5 * Z(z, "Swiss modernism") - 0.5 * Z(z, "brutalism");
  return {
    colours: colourRoles(reading.palette, params, treat),
    type: TYPE[key],
    radius: Math.round(clamp(12 + 5 * round + 8 * (treat.soft ?? 0) + 6 * (treat.playful ?? 0) - 10 * (treat.raw ?? 0) - 6 * (treat.geometric ?? 0), 0, 28)),
    density: clamp(0.5 + 0.12 * (Z(z, "dense collage") + Z(z, "tiled contact sheet") - Z(z, "generous negative space") - Z(z, "single centred object")) + 0.3 * params.expression - 0.15 - 0.35 * (treat.minimal ?? 0)),
    relief: clamp(0.15 + 0.7 * params.depth * (1 - 0.7 * (treat.retro ?? 0)) - 0.3 * (treat.minimal ?? 0)),
  };
}

// ---- exports ----------------------------------------------------------------------

export const FONT_NAMES: Record<FontKey, string> = {
  grotesk: "Hanken Grotesk", condensed: "Anton", mono: "JetBrains Mono", pixel: "Silkscreen", didone: "Bodoni Moda", script: "Pinyon Script", gothic: "UnifrakturCook",
  dots: "Doto", wide: "Michroma", hand: "Caveat", round: "Nunito", heavy: "Archivo Black", mincho: "Shippori Mincho",
};

const ROLE_KEYS = ["ground", "surface", "ink", "muted", "line", "accent", "onAccent", "second"] as const;
const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "direction";

export function tokensCss(name: string, s: System): string {
  const lines = ROLE_KEYS.map((k) => `  --${kebab(k)}: ${hex(s.colours[k])}; /* ${colourName(s.colours[k])} */`);
  const space = Math.round(lerp(28, 14, s.density));
  return [
    `/* ${name} */`, ":root {", ...lines, "",
    `  --font-display: "${FONT_NAMES[s.type.display]}", sans-serif;`, `  --font-text: "${FONT_NAMES[s.type.text]}", sans-serif;`,
    `  --display-weight: ${s.type.weight};`, `  --display-tracking: ${s.type.tracking}em;`, `  --display-leading: ${s.type.leading};`, `  --display-case: ${s.type.upper ? "uppercase" : "none"};`, "",
    `  --radius: ${s.radius}px;`, `  --radius-small: ${Math.round(s.radius * 0.55)}px;`, `  --space: ${space}px;`,
    `  --shadow: 0 ${Math.round(2 + 6 * s.relief)}px ${Math.round(8 + 26 * s.relief)}px rgb(0 0 0 / ${(s.colours.dark ? 0.4 : 0.06 + 0.14 * s.relief).toFixed(2)});`,
    "}",
  ].join("\n");
}

export function tokensTailwind(name: string, s: System): string {
  return [
    `/* ${name}: Tailwind CSS 4 */`, "@theme {", ...ROLE_KEYS.map((k) => `  --color-${kebab(k)}: ${hex(s.colours[k])};`),
    `  --font-display: "${FONT_NAMES[s.type.display]}", sans-serif;`, `  --font-text: "${FONT_NAMES[s.type.text]}", sans-serif;`,
    `  --radius-card: ${s.radius}px;`, `  --radius-control: ${Math.round(s.radius * 0.55)}px;`, "}",
  ].join("\n");
}

export function tokensJson(name: string, s: System, prompt: string): string {
  return JSON.stringify({
    name, id: slug(name),
    colour: Object.fromEntries(ROLE_KEYS.map((k) => [k, { value: hex(s.colours[k]), name: colourName(s.colours[k]) }])),
    contrast: { inkOnGround: round(contrast(s.colours.ink, s.colours.ground)), textOnAccent: round(contrast(s.colours.onAccent, s.colours.accent)), mutedOnGround: round(contrast(s.colours.muted, s.colours.ground)) },
    type: { display: FONT_NAMES[s.type.display], text: FONT_NAMES[s.type.text], weight: s.type.weight, tracking: s.type.tracking, uppercase: s.type.upper, leading: s.type.leading },
    radius: s.radius, density: round(s.density), relief: round(s.relief), prompt,
  }, null, 2);
}
const round = (x: number) => Math.round(x * 100) / 100;
export const fileName = slug;
