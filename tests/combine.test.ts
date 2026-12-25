// Roles, ways to mix, the design system and the subject masks, on the board.

import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import sharp from "sharp";
import { readColours, type Swatch } from "../src/app/colour";
import { readWords, TERMS } from "../src/app/lexicon";
import { readLook, type Look } from "../src/app/look";
import { loadSpace } from "../src/app/space";
import { suggest, type Giver } from "../src/app/suggest";
import { mixPalette, promptOf, synthesize, type Material } from "../src/app/synth";
import { colourRoles, contrast, systemOf, tokensCss, tokensJson, tokensTailwind } from "../src/app/system";
import { MIXES, NEUTRAL, ROLES, upgrade, VARIANTS, type Version } from "../src/app/types";
import { refineMask, SUBJECT_GRID, subjectMask } from "../src/lib/subject";

const { items } = loadSpace();
const CELL = 128;
let atlas: Buffer;
let masks: Buffer;
let wide = 0;

before(async () => {
  const a = await sharp("public/atlas.webp").ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  atlas = a.data;
  wide = a.info.width;
  masks = await sharp("public/subjects.webp").ensureAlpha().raw().toBuffer();
});

function cell(i: number): Uint8Array {
  const out = new Uint8Array(CELL * CELL * 4);
  for (let y = 0; y < CELL; y++) {
    for (let x = 0; x < CELL; x++) {
      const s = ((Math.floor(i / 16) * CELL + y) * wide + (i % 16) * CELL + x) * 4;
      const d = (y * CELL + x) * 4;
      for (let c = 0; c < 3; c++) out[d + c] = atlas[s + c];
      out[d + 3] = masks[s];
    }
  }
  return out;
}
const at = (n: string) => items.findIndex((it) => it.id.startsWith(`${n}_`));
const looks = new Map<number, Look>();
function giver(n: string | number): Giver & Material {
  const i = typeof n === "number" ? n : at(n);
  if (!looks.has(i)) looks.set(i, readLook(cell(i), items[i].w / items[i].h));
  return { ref: items[i].id, look: looks.get(i)!, z: readWords(items[i].siglip), swatches: readColours(cell(i)).swatches, fused: items[i].fused };
}

describe("subjects", () => {
  it("finds the logo in the leather and the face in the pixels", () => {
    const mean = (n: string, x0: number, y0: number, x1: number, y1: number) => {
      const px = cell(at(n));
      let s = 0;
      let c = 0;
      for (let y = Math.round(y0 * CELL); y < y1 * CELL; y++) {
        for (let x = Math.round(x0 * CELL); x < x1 * CELL; x++) {
          s += px[(y * CELL + x) * 4 + 3];
          c++;
        }
      }
      return s / c / 255;
    };
    assert.ok(mean("006", 0.35, 0.4, 0.65, 0.6) > 0.4, "logo");
    assert.ok(mean("006", 0, 0.8, 1, 1) < 0.1, "plain leather");
    assert.ok(mean("185", 0.33, 0.35, 0.6, 0.65) > 0.15, "smile");
    assert.ok(mean("185", 0.85, 0.85, 1, 1) < 0.05, "caption in the corner");
  });
  it("separates two groups of patches and takes the inner one", () => {
    const P = SUBJECT_GRID ** 2;
    const dim = 8;
    const tokens = new Float32Array(P * dim);
    const inside = (i: number) => Math.hypot((i % SUBJECT_GRID) - 14, Math.floor(i / SUBJECT_GRID) - 14) < 7;
    for (let i = 0; i < P; i++) for (let d = 0; d < dim; d++) tokens[i * dim + d] = (inside(i) ? (d < 4 ? 1 : 0) : d < 4 ? 0 : 1) + 0.05 * Math.sin(i * 3.1 + d);
    const m = subjectMask(tokens, dim);
    assert.ok(m[14 * SUBJECT_GRID + 14] > 0.9);
    assert.ok(m[0] < 0.1);
  });
  it("on a plain ground the mask follows the pixels without a model", () => {
    const px = new Uint8Array(CELL * CELL * 4).fill(255);
    for (let y = 40; y < 88; y++) for (let x = 30; x < 98; x++) px.set([20, 20, 30, 255], (y * CELL + x) * 4);
    const m = refineMask(px, CELL, null);
    assert.equal(m[64 * CELL + 64], 255);
    assert.equal(m[10 * CELL + 10], 0);
  });
});

describe("who gives what", () => {
  it("letters and logos give form, leather gives material", () => {
    const s = suggest([giver("006"), giver("185")]);
    assert.equal(s.roles.form, items[at("185")].id);
    assert.equal(s.roles.matter, items[at("006")].id);
  });
  it("does not depend on the order of the sources", () => {
    const a = suggest([giver("006"), giver("185")]);
    const b = suggest([giver("185"), giver("006")]);
    assert.deepEqual(a, b);
  });
  it("every role goes to a source, and form and material differ", () => {
    for (let k = 0; k < 60; k++) {
      const list = [giver((k * 37) % 207), giver((k * 53 + 11) % 207), giver((k * 71 + 29) % 207)].slice(0, 2 + (k % 2));
      if (new Set(list.map((g) => g.ref)).size < list.length) continue;
      const s = suggest(list);
      for (const r of ROLES) assert.ok(list.some((g) => g.ref === s.roles[r]));
      assert.notEqual(s.roles.form, s.roles.matter);
      assert.deepEqual([...s.order].sort(), [...MIXES].sort());
      assert.notEqual(s.order[0], "split");
    }
  });
  it("with three sources, a third one gives the colour", () => {
    const list = [giver("006"), giver("185"), giver("038")];
    assert.equal(suggest(list).roles.colour, items[at("038")].id);
  });
  it("takes words from the source with the role", () => {
    const [leather, pixels] = [giver("006"), giver("185")];
    const how = { roles: { form: pixels.ref, matter: leather.ref, colour: leather.ref, light: pixels.ref }, mix: { press: 1 } };
    const a = synthesize([leather, pixels], [1, 1], NEUTRAL, {}, null, how);
    assert.equal(a.facets.material[0], "leather");
    assert.equal(a.facets.form[0], "square pixel blocks");
    assert.match(a.description, /^Square pixel blocks pressed into leather, in /);
    const b = synthesize([leather, pixels], [1, 1], NEUTRAL, {}, null, { ...how, roles: { ...how.roles, form: leather.ref, matter: pixels.ref } });
    assert.notDeepEqual(a.facets.material, b.facets.material);
  });
});

describe("design system", () => {
  const cases = () => Array.from({ length: 69 }, (_, k) => [giver((k * 3) % 207), giver((k * 29 + 5) % 207)] as const);
  it("text can be read on every direction and every version", () => {
    for (const [a, b] of cases()) {
      for (const treat of [{}, ...VARIANTS.map((v) => ({ [v]: 0.85 }))]) {
        const palette: Swatch[] = mixPalette([a, b], [1, 1], NEUTRAL, treat, b.ref);
        const c = colourRoles(palette, NEUTRAL, treat);
        const name = `${a.ref.slice(0, 3)}+${b.ref.slice(0, 3)} ${JSON.stringify(treat)}`;
        assert.ok(contrast(c.ink, c.ground) >= 7, `ink ${name} ${contrast(c.ink, c.ground).toFixed(2)}`);
        assert.ok(contrast(c.muted, c.ground) >= 4.5, `muted ${name} ${contrast(c.muted, c.ground).toFixed(2)}`);
        assert.ok(contrast(c.onAccent, c.accent) >= 4.5, `button ${name} ${contrast(c.onAccent, c.accent).toFixed(2)}`);
        assert.ok(contrast(c.accent, c.ground) >= 2.95, `accent ${name} ${contrast(c.accent, c.ground).toFixed(2)}`);
      }
    }
  });
  it("different sources give different systems", () => {
    const css = cases().slice(0, 12).map(([a, b]) => tokensCss("x", systemOf(synthesize([a, b], [1, 1], NEUTRAL, {}, null), NEUTRAL, {})));
    assert.equal(new Set(css).size, 12);
  });
  it("the type facet decides the typeface, also when it is typed over", () => {
    const r = synthesize([giver(0), giver(5)], [1, 1], NEUTRAL, {}, null);
    assert.equal(systemOf(r, NEUTRAL, {}, "blackletter, very large").type.display, "gothic");
    assert.equal(systemOf(r, NEUTRAL, {}, "something unknown").type.display, "grotesk");
  });
  it("exports are complete and valid", () => {
    const r = synthesize([giver("006"), giver("185")], [1, 1], NEUTRAL, {}, null);
    const s = systemOf(r, NEUTRAL, {});
    const json = JSON.parse(tokensJson("Leather Pixel", s, "prompt"));
    assert.equal(json.id, "leather-pixel");
    assert.ok(json.contrast.inkOnGround >= 7);
    for (const t of ["--ground: #", "--on-accent: #", "--font-display:", "--radius:", "--shadow:"]) assert.ok(tokensCss("x", s).includes(t), t);
    assert.ok(tokensTailwind("x", s).includes("@theme {"));
    assert.ok(!/NaN|undefined/.test(tokensCss("x", s) + tokensTailwind("x", s)));
  });
});

describe("versions", () => {
  it("work saved before roles and mixes keeps its look", () => {
    const old = { id: "v-1", parents: [], sources: [], params: { cohesion: 0.2, contrast: 0.5, expression: 0.5, interpretation: 0.3 }, treat: {}, seed: 1, edits: {}, by: "combine", t: 0 } as unknown as Version;
    const v = upgrade(old);
    assert.deepEqual(v.mix, { split: 1 });
    assert.equal(v.params.cohesion, 0.2);
    assert.equal(v.params.depth, NEUTRAL.depth);
    assert.equal(upgrade(v), v);
  });
  it("the prompt says which reference gives what", () => {
    const [a, b] = [giver("006"), giver("185")];
    const how = { roles: { form: b.ref, matter: a.ref, colour: a.ref, light: b.ref }, mix: { ink: 1 } };
    const v: Version = { id: "v-1", parents: [], sources: [{ ref: a.ref, weight: 0.5 }, { ref: b.ref, weight: 0.5 }], params: NEUTRAL, treat: {}, mix: how.mix, roles: how.roles, seed: 1, edits: {}, by: "combine", t: 0 };
    const p = promptOf(synthesize([a, b], [1, 1], NEUTRAL, {}, null, how), v);
    assert.match(p, /References: material and colour from 1, form and light from 2/);
    assert.match(p, /Combine: Print the form in one ink/);
    assert.ok(TERMS.length === 179);
  });
});
