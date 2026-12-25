import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readAxes, readWords, TERMS } from "../src/app/lexicon";
import { loadSpace } from "../src/app/space";
import { readTaste, type Signal, type SignalKind, type TasteImage } from "../src/app/taste";
import { NEUTRAL } from "../src/app/types";
import { Spring } from "../src/app/engine/spring";

const { items } = loadSpace();
const images: TasteImage[] = items.map((it) => ({ id: it.id, fused: it.fused, z: readWords(it.siglip), axes: readAxes(it.siglip) }));
const at = (n: string) => items.findIndex((it) => it.id.startsWith(`${n}_`));
const id = (n: string) => items[at(n)].id;
const now = 1_800_000_000_000;
const log = (k: SignalKind, list: string[], over: Partial<Signal> = {}): Signal[] => list.map((n) => ({ t: now, k, ids: [id(n)], ...over }));

const green = ["026", "025", "027", "030", "022", "021"];
const dark = ["043", "148", "185", "088", "083", "085"];

describe("taste", () => {
  it("says nothing without evidence", () => {
    const t = readTaste([], images, now);
    assert.equal(t.words.length, 0);
    assert.equal(t.contradictions.length, 0);
    assert.equal(t.proposal, null);
    assert.deepEqual(t.defaults, NEUTRAL);
    assert.ok(t.affinity.every((x) => x === 0));
  });
  it("needs several different images before it uses a word", () => {
    assert.equal(readTaste(log("save", ["026"]), images, now).words.length, 0);
    assert.equal(readTaste([...log("save", ["026"]), ...log("save", ["026"]), ...log("save", ["026"])], images, now).words.length, 0);
  });
  it("likes images near the kept ones and not those near the discarded", () => {
    const t = readTaste([...log("save", green), ...log("discard", ["130", "112", "109"])], images, now);
    assert.ok(t.affinity[at("031")] > 0.1, "another green image, never touched");
    assert.ok(t.affinity[at("130")] < 0);
    assert.ok(t.words.some((w) => TERMS[w.i].label === "landscape photograph" && w.score > 0));
  });
  it("keeps two unrelated likes apart and offers to combine them", () => {
    const t = readTaste([...log("save", green), ...log("save", dark)], images, now);
    assert.ok(t.affinity[at("026")] > 0.4 && t.affinity[at("148")] > 0.4);
    assert.ok(t.contradictions.length > 0);
    assert.ok(t.proposal);
    const side = (x: string) => (green.some((n) => id(n) === x) ? "green" : "dark");
    assert.notEqual(side(t.proposal[0]), side(t.proposal[1]));
  });
  it("a correction by hand outweighs what was counted", () => {
    const base = readTaste(log("save", green), images, now);
    const word = TERMS[base.words[0].i].label;
    const t = readTaste([...log("save", green), { t: now, k: "further", ids: [], word }, { t: now, k: "further", ids: [], word }], images, now);
    assert.ok((t.words.find((w) => TERMS[w.i].label === word)?.score ?? -1) < base.words[0].score);
  });
  it("old signals fade", () => {
    const year = 365 * 24 * 3600 * 1000;
    const fresh = readTaste(log("save", green), images, now).affinity[at("026")];
    assert.ok(readTaste(log("save", green, { t: now - year }), images, now).affinity[at("026")] < fresh * 0.4);
  });
  it("new directions start toward the usual slider positions, not at them", () => {
    const params = { ...NEUTRAL, expression: 1 };
    const t = readTaste(Array.from({ length: 8 }, () => log("refine", ["026"], { params })).flat(), images, now);
    assert.ok(t.defaults.expression > 0.6 && t.defaults.expression < 1);
    assert.equal(t.defaults.contrast, NEUTRAL.contrast);
  });
});

describe("spring", () => {
  const feel = { stiffness: 300, damping: 0.8 };
  it("does not depend on the frame rate", () => {
    const run = (n: number) => {
      const s = new Spring(0);
      s.to = 100;
      for (let i = 0; i < n; i++) s.step(0.12 / n, feel);
      return s.x;
    };
    assert.ok(Math.abs(run(3) - run(60)) < 1e-6);
  });
  it("keeps position and speed when it gets a new target", () => {
    const s = new Spring(0);
    s.to = 100;
    for (let i = 0; i < 6; i++) s.step(1 / 60, feel);
    const { x, v } = s;
    s.to = -50;
    assert.equal(s.x, x);
    assert.equal(s.v, v);
    s.step(1 / 1000, feel);
    assert.ok(Math.abs(s.x - x) < Math.abs(v) / 1000 + 0.05);
  });
  it("comes to rest", () => {
    const s = new Spring(0);
    s.to = 1;
    let n = 0;
    while (s.step(1 / 60, feel) && n++ < 600);
    assert.equal(s.x, 1);
    assert.ok(n < 120);
  });
});
