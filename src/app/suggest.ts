// Who gives what, and which way to mix fits. Rules over measured numbers: how
// clear each subject is, how good each material sample is, how glossy, how
// colourful.
//
// This only picks where to start. Scored with the vision models on 48 rendered
// pairs, rules like these beat chance by a little, not by much. So the dock
// always shows every way to mix, rendered for the pair at hand.

import { chroma, type Swatch } from "./colour";
import { TERMS } from "./lexicon";
import type { Look } from "./look";
import { clamp, MIXES, type MixKey, type Role } from "./types";

export interface Giver {
  ref: string;
  look: Look;
  z: Float32Array;
  swatches: Swatch[];
}

export interface Suggestion {
  roles: Record<Role, string>;
  order: MixKey[]; // best first
}

const index = (label: string) => TERMS.findIndex((t) => t.label === label);
const strongest = (z: Float32Array, list: number[]) => Math.max(...list.map((i) => z[i] ?? 0));
const GLOSS = ["liquid chrome", "brushed metal", "clear glass", "glazed ceramic", "specular highlights", "wax seal", "holographic foil", "translucent plastic"].map(index);
const GLASS = ["clear glass", "frosted glass", "water and liquid", "translucent plastic", "soft lens blur", "smoke and vapour"].map(index);
const DRAWN = ["neo-grotesque sans type", "monospaced type", "pixel type", "script lettering", "blackletter", "dot matrix numerals", "pixel art", "icon set", "pencil line drawing", "vector illustration", "thin hairlines"].map(index);
const TEXTY = ["mobile app interface", "web page", "tiny technical labels", "monospaced type", "neo-grotesque sans type", "bold condensed type", "data visualisation", "annotated diagram", "icon set", "modular grid", "strict column layout"].map(index);
const SCENE = ["landscape photograph", "architectural photograph", "wide horizon", "full-bleed image", "portrait photograph", "cinematic"].map(index);
const MATERIAL = TERMS.map((t, i) => (t.facet === "material" ? i : -1)).filter((i) => i >= 0);

// How much of a material a source really is: its best sample, unless the image
// is a page or a screen. A poor material is used as soft colour instead.
export const bodyOf = (look: Look, z: Float32Array) => clamp(look.matter * (1 - 0.65 * clamp(strongest(z, TEXTY) / 2.4)) + 0.15 * clamp(strongest(z, MATERIAL) / 3));

export const glossOf = (z: Float32Array) => clamp(strongest(z, GLOSS) / 3);
export const vividness = (s: Swatch[]) => s.reduce((a, x) => a + chroma(x.lab) * Math.sqrt(x.share), 0);

export function suggest(givers: Giver[]): Suggestion {
  const n = givers.length;
  const form = givers.map((g) => g.look.clarity + 0.12 * clamp(strongest(g.z, DRAWN) / 2));
  const matter = givers.map((g) => bodyOf(g.look, g.z));
  // The best pair of different sources for form and matter.
  let f = 0;
  let m = Math.min(1, n - 1);
  let best = -Infinity;
  for (let a = 0; a < n; a++) {
    for (let b = 0; b < n; b++) {
      if (n > 1 && a === b) continue;
      const s = form[a] + matter[b];
      if (s > best) {
        best = s;
        f = a;
        m = b;
      }
    }
  }
  const vivid = givers.map((g) => vividness(g.swatches));
  // With two sources the material keeps its own colours. With more, the most
  // colourful of the others brings the palette, and the last one the light.
  const rest = givers.map((_, i) => i).filter((i) => i !== f && i !== m).sort((a, b) => vivid[b] - vivid[a]);
  const c = rest[0] ?? m;
  const l = rest[1] ?? rest[0] ?? f;
  const roles: Record<Role, string> = { form: givers[f].ref, matter: givers[m].ref, colour: givers[c].ref, light: givers[l].ref };

  const score = scoreMixes(traitsOf(givers[f], givers[m], vivid[m]));
  return { roles, order: MIXES.slice().sort((a, b) => score[b] - score[a]) };
}

export interface PairTraits {
  clear: number; // the form is a clear shape
  body: number; // the matter is a real material
  drawn: number; // the form is a drawing, a letter or an icon
  glass: number; // the matter is something to look through
  scene: number; // the matter is a view worth seeing whole
  vivid: number; // the matter has strong colour
}

export function traitsOf(F: Giver, M: Giver, vivid: number): PairTraits {
  return {
    clear: F.look.clarity, body: bodyOf(M.look, M.z), drawn: clamp(strongest(F.z, DRAWN) / 2.2),
    glass: clamp(strongest(M.z, GLASS) / 2.6), scene: clamp(strongest(M.z, SCENE) / 2.4), vivid: clamp(vivid / 0.12),
  };
}

export function scoreMixes({ clear, body, drawn, glass, scene, vivid }: PairTraits): Record<MixKey, number> {
  return {
    press: 0.15 + 0.55 * clear + 0.55 * body + 0.1 * drawn,
    wear: 0.15 + 0.75 * clear + 0.35 * body - 0.35 * drawn,
    window: 0.5 * clear + 0.55 * scene + 0.05 * (1 - body),
    ink: 0.17 + 0.35 * clear + 0.4 * drawn + 0.35 * body,
    glass: 0.33 + 0.8 * glass + 0.1 * (1 - clear),
    weave: 0.45 + 0.35 * (1 - clear) + 0.1 * body,
    mosaic: 0.3 + 0.2 * clear + 0.15 * (1 - body),
    tint: 0.35 + 0.35 * (1 - body) * vivid,
    split: 0,
  };
}
