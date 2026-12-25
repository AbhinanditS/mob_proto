// The parts that decide what a direction says, tested on the real board.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { dot } from "../src/lib/vectors";
import { AXES, PULL, TERMS, readWords, wordVector } from "../src/app/lexicon";
import { loadSpace, rankByText } from "../src/app/space";
import { between, expMean, promptOf, references, relate, scoreWords, sheetOf, synthesize, type Material } from "../src/app/synth";
import { FACETS, NEUTRAL, VARIANTS, type Version } from "../src/app/types";

const { items } = loadSpace();
const words = items.map((it) => readWords(it.siglip));
const at = (n: string) => items.findIndex((it) => it.id.startsWith(`${n}_`));
const material = (n: string): Material => ({
  ref: items[at(n)].id, z: words[at(n)], fused: items[at(n)].fused, swatches: [{ lab: [0.5, 0.05, 0.02], share: 0.7 }, { lab: [0.9, 0, 0], share: 0.3 }],
});
const leather = material("006");
const glass = material("082");
const hills = material("026");
const pixels = material("148");
const top = (z: Float32Array, n: number) => TERMS.map((_, i) => i).sort((a, b) => z[b] - z[a]).slice(0, n).map((i) => TERMS[i].label);
const affinity = (z: Float32Array, m: Material) => {
  let s = 0;
  let a = 0;
  let b = 0;
  for (let i = 0; i < z.length; i++) {
    s += z[i] * m.z[i];
    a += z[i] ** 2;
    b += m.z[i] ** 2;
  }
  return s / Math.sqrt(a * b);
};

describe("lexicon", () => {
  it("reads what is plainly in an image", () => {
    assert.equal(top(leather.z, 1)[0], "leather");
    assert.ok(top(hills.z, 5).includes("landscape photograph"));
    assert.equal(top(words[at("088")], 1)[0], "eclipse rim light");
  });
  it("has one effect per word for every slider direction", () => {
    for (const k of ["expression", "abstraction", ...VARIANTS]) assert.equal(PULL[k].length, TERMS.length);
    assert.equal(AXES.length, 6);
  });
  it("answers its own words in search without a model", () => {
    const v = wordVector("Leather");
    assert.ok(v);
    assert.equal(rankByText(v, items)[0], at("006"));
    assert.equal(wordVector("a very specific sentence"), null);
  });
});

describe("sliders", () => {
  it("exponential mean moves from the maximum to the minimum", () => {
    const w = [0.5, 0.5];
    assert.ok(expMean([0, 2], w, 8) > 1.8);
    assert.ok(expMean([0, 2], w, -8) < 0.2);
    assert.ok(Math.abs(expMean([0, 2], w, 0) - 1) < 1e-9);
  });
  it("blend moves the reading steadily from one source to the other", () => {
    let last = -Infinity;
    for (const t of [0.05, 0.25, 0.5, 0.75, 0.95]) {
      const z = scoreWords([hills, pixels], [1 - t, t], NEUTRAL, {}, null);
      const lean = affinity(z, pixels) - affinity(z, hills);
      assert.ok(lean > last, `blend ${t}`);
      last = lean;
    }
  });
  it("cohesion favours words both sources share", () => {
    const shared = (c: number) => {
      const z = scoreWords([leather, glass], [1, 1], { ...NEUTRAL, cohesion: c }, {}, null);
      return top(z, 12).filter((l) => { const i = TERMS.findIndex((t) => t.label === l); return leather.z[i] > 0 && glass.z[i] > 0; }).length;
    };
    assert.ok(shared(1) > shared(0));
  });
  it("contrast brings out words that divide the sources", () => {
    const gap = (c: number) => {
      const z = scoreWords([hills, pixels], [1, 1], { ...NEUTRAL, contrast: c }, {}, null);
      return top(z, 12).reduce((s, l) => { const i = TERMS.findIndex((t) => t.label === l); return s + Math.abs(hills.z[i] - pixels.z[i]); }, 0);
    };
    assert.ok(gap(1) > gap(0));
  });
  it("each version leans toward the quality it is named after", () => {
    for (const k of VARIANTS) {
      const mean = (treat: object) => {
        const z = scoreWords([leather, glass], [1, 1], NEUTRAL, treat, null);
        return top(z, 15).reduce((s, l) => s + PULL[k][TERMS.findIndex((t) => t.label === l)], 0);
      };
      assert.ok(mean({ [k]: 0.85 }) > mean({}), k);
    }
  });
});

describe("directions", () => {
  const version = (over: Partial<Version> = {}): Version => ({
    id: "v-1", parents: [], sources: [{ ref: leather.ref, weight: 0.5 }, { ref: glass.ref, weight: 0.5 }], params: NEUTRAL, treat: {}, mix: { press: 1 }, roles: {}, seed: 1, edits: {}, by: "combine", t: 0, ...over,
  });
  const read = (treat = {}) => synthesize([leather, glass], [1, 1], NEUTRAL, treat, null);

  it("is the same every time it is read", () => {
    assert.deepEqual(read().facets, read().facets);
    assert.equal(read().name, read().name);
  });
  it("different sources give different names, also in the same version", () => {
    const names = [[leather, glass], [hills, pixels], [glass, hills]].map((m) => synthesize(m, [1, 1], NEUTRAL, { organic: 0.85 }, null).name);
    assert.equal(new Set(names).size, 3);
  });
  it("combines images that are far apart without complaint", () => {
    const r = synthesize([hills, pixels], [1, 1], NEUTRAL, {}, null);
    for (const f of FACETS) assert.ok(r.facets[f].length > 0, f);
    assert.ok(r.tension);
  });
  it("the person's words win over the model's, the model's over the device's", () => {
    const r = read();
    const s = sheetOf(r, version({ words: { name: "Model", description: "Model text" }, edits: { name: "Mine", facets: { material: "waxed canvas" } } }));
    assert.equal(s.name, "Mine");
    assert.equal(s.description, "Model text");
    assert.equal(s.facets.material, "waxed canvas");
    assert.equal(s.facets.form, r.facets.form.join(", "));
  });
  it("the prompt has every facet, the palette and the treatment", () => {
    const p = promptOf(read(), version());
    for (const line of ["Material:", "Form:", "Palette: #", "Treatment:", "Avoid:"]) assert.ok(p.includes(line), line);
  });
});

describe("relationships", () => {
  const pairs = Float32Array.from(items.slice(0, 80).flatMap((a, i) => items.slice(i + 1, 80).map((b) => dot(a.fused, b.fused)))).sort();
  it("tells what is shared and what is not", () => {
    const r = relate(leather, glass, pairs);
    assert.ok(r.a.includes("leather"));
    assert.ok(!r.b.includes("leather"));
    assert.equal(relate(leather, leather, pairs).similarity, 1);
  });
  it("finds images between two others, in order", () => {
    const list = between(hills.fused!, pixels.fused!, items, new Set([hills.ref, pixels.ref]), 7);
    assert.equal(list.length, 7);
    assert.equal(new Set(list.map((x) => x.id)).size, 7);
    const lean = list.map((x) => { const f = items.find((it) => it.id === x.id)!.fused; return dot(pixels.fused!, f) - dot(hills.fused!, f); });
    assert.ok(lean[6] > lean[0]);
  });
  it("references leave out the sources", () => {
    const r = synthesize([leather, glass], [1, 1], NEUTRAL, {}, null);
    const refs = references(r, items, (i) => words[i], new Set([leather.ref, glass.ref]), 8);
    assert.equal(refs.length, 8);
    assert.ok(!refs.includes(leather.ref));
  });
});
