// Field, Detail and Breed: what they compute, without a screen.

import assert from "node:assert/strict";
import fs from "node:fs";
import { before, describe, it } from "node:test";
import sharp from "sharp";
import { DETAIL_DIM, PARTS, pack, project, readBasis } from "../src/lib/details";
import { readColours } from "../src/app/colour";
import { TERMS } from "../src/app/lexicon";
import { readLook } from "../src/app/look";
import { measure, places, Q } from "../src/app/measure";
import { cut, inside, relax, site, soften, type Site } from "../src/app/play/cells";
import { firstLitter, litter, partOf, spot } from "../src/app/play/breed";
import { DRAWN, drawMarks, GENES, inksOf, isPhoto, RULES, SvgPen, type Source } from "../src/app/play/sketch";
import { OPEN, play, rangeOf } from "../src/app/play/state";
import { Wall } from "../src/app/play/wall";
import { store } from "../src/app/store";

const items = store.lib.items;
const id = (n: string) => items.find((it) => it.id.startsWith(`${n}_`))!.id;
const BOX = { x: 10, y: 20, w: 600, h: 400 };
let seed = 11;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

describe("the mosaic", () => {
  const make = (n: number): Site[] => Array.from({ length: n }, (_, k) => site(k, BOX.x + rnd() * BOX.w, BOX.y + rnd() * BOX.h));
  it("covers the whole field without gaps or overlaps", () => {
    const s = make(40);
    cut(s, BOX);
    assert.ok(Math.abs(s.reduce((a, q) => a + q.area, 0) - BOX.w * BOX.h) < 1);
    for (let k = 0; k < 200; k++) {
      const x = BOX.x + rnd() * BOX.w;
      const y = BOX.y + rnd() * BOX.h;
      assert.equal(s.filter((q) => inside(q.poly, x, y)).length, 1);
    }
  });
  it("reaches the sizes that are asked for, also when they change", () => {
    const s = make(24);
    const ask = (big: number) => {
      const w = s.map((_, k) => (k === big ? 9 : 1));
      const sum = w.reduce((a, b) => a + b, 0);
      s.forEach((q, k) => (q.want = (w[k] / sum) * BOX.w * BOX.h));
    };
    for (const big of [3, 17]) {
      ask(big);
      for (let k = 0; k < 240; k++) relax(s, BOX, 0.12, 0.42);
      for (const q of s) assert.ok(Math.abs(q.area - q.want) / q.want < 0.12, `${q.key}: ${q.area.toFixed(0)} of ${q.want.toFixed(0)}`);
    }
  });
  it("rounded stones stay inside their cells", () => {
    const s = make(30);
    for (let k = 0; k < 40; k++) relax(s.map((q) => ((q.want = (BOX.w * BOX.h) / 30), q)), BOX);
    for (const q of s) {
      const p = soften(q.poly, 2, 14, []);
      assert.ok(p.length > 12 && p.every(Number.isFinite));
      for (let k = 0; k < p.length; k += 2) assert.ok(inside(q.poly, p[k] + (q.cx - p[k]) * 0.02, p[k + 1] + (q.cy - p[k + 1]) * 0.02));
    }
  });
});

describe("plain qualities", () => {
  const image = (f: (x: number, y: number) => number) => {
    const px = new Uint8Array(128 * 128 * 4).fill(255);
    for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) px.set([0, 0, 0].map(() => f(x, y)), (y * 128 + x) * 4);
    return measure(px, 1);
  };
  it("tell empty from full, dark from light, curved from straight", () => {
    const empty = image(() => 250);
    const grid = image((x) => ((x >> 2) % 2 ? 20 : 240)); // stripes: every edge is upright
    const disc = image((x, y) => 240 - 220 * Math.max(0, Math.min(1, 41 - Math.hypot(x - 64, y - 64))));
    const night = image(() => 12);
    assert.ok(grid[0] > empty[0] + 0.2);
    assert.ok(empty[1] > night[1] + 0.5);
    assert.ok(grid[4] > 0.8 && Math.abs(disc[4]) < 0.25);
  });
  it("are places from 0 to 1, and equal values share one", () => {
    assert.deepEqual(places([5, 1, 3]), [1, 0, 0.5]);
    assert.deepEqual(places([2, 2, 9]), [0.25, 0.25, 1]);
    for (const it of items.slice(0, 20)) assert.equal(play.placeOf(it.id).length, Q);
  });
});

describe("taste", () => {
  it("picks that agree make a short range, picks that differ a long one", () => {
    assert.deepEqual(rangeOf([], []), OPEN);
    const same = rangeOf([0.8, 0.82, 0.79, 0.81], [1, 1, 1, 1]);
    const mixed = rangeOf([0.05, 0.95, 0.4, 0.7], [1, 1, 1, 1]);
    assert.ok(same.half < 0.34 && same.at > 0.6, JSON.stringify(same));
    assert.ok(mixed.half > 0.45, JSON.stringify(mixed));
    assert.ok(rangeOf([0.8], [1]).half > same.half);
  });
  const rank = (n: string) => {
    const f = Array.from({ length: Q }, (_, q) => play.fader(q));
    const s = items.map((_, i) => play.score(i, f));
    const me = s[items.findIndex((it) => it.id === id(n))];
    return s.filter((x) => x > me).length;
  };
  it("liking one landscape brings the others, throwing one out sends them away", () => {
    play.start([id("026")]);
    const near = ["025", "021", "023", "027"].map(rank);
    assert.ok(near.every((r) => r < 14), near.join());
    play.clear();
    play.drops.set(id("026"), 1);
    assert.ok(["025", "021", "023", "027"].map(rank).every((r) => r > 180));
    play.clear();
  });
  it("a range set by hand is kept to", () => {
    play.set[1] = { at: 0.1, half: 0.1 };
    const f = Array.from({ length: Q }, (_, q) => play.fader(q));
    const best = items.map((_, i) => i).sort((a, b) => play.score(b, f) - play.score(a, f)).slice(0, 30);
    assert.ok(best.every((i) => play.placeOf(items[i].id)[1] < 0.25));
    play.clear();
  });
  it("names only what all picks share", () => {
    play.start([id("026"), id("025"), id("021"), id("023")]);
    assert.ok(play.traits().length > 0);
    for (let k = 0; k < 40; k++) {
      const picks = [0, 1, 2].map((j) => (k * 31 + j * 67 + 5) % items.length);
      play.start(picks.map((i) => items[i].id));
      for (const w of play.traits()) {
        const t = TERMS.findIndex((x) => x.label === w);
        for (const i of picks) assert.ok(store.lib.wordsOf(i)[t] >= 0.35, `${w} in ${items[i].id.slice(0, 3)}`);
      }
    }
    play.start([id("026"), id("025")]);
    assert.deepEqual(play.traits(), [], "two are not enough");
    play.clear();
  });
});

describe("details", () => {
  const wall = new Wall();
  before(async () => {
    const real = globalThis.fetch;
    globalThis.fetch = (async (u: string) => new Response(fs.readFileSync(`public${u}`))) as typeof fetch;
    await wall.load(() => {});
    globalThis.fetch = real;
  });
  const top = (n: number) => {
    const m = (wall as unknown as { match: Map<string, { score: number }> }).match;
    return [...m].sort((a, b) => b[1].score - a[1].score).slice(0, n).map(([k]) => k.slice(0, 3));
  };
  it("an eye finds the other eyes", () => {
    wall.compare([{ ref: id("157"), x: 0.45, y: 0.42 }], true);
    const t = top(6);
    assert.equal(t[0], "157");
    for (const n of ["049", "153", "048"]) assert.ok(t.includes(n), `${n} in ${t}`);
  });
  it("two details look for images that have both", () => {
    wall.compare([{ ref: id("006"), x: 0.5, y: 0.5 }], true);
    const one = top(8);
    wall.compare([{ ref: id("006"), x: 0.5, y: 0.5 }, { ref: id("031"), x: 0.1, y: 0.1 }], true);
    assert.notDeepEqual(top(8), one);
    assert.ok(play.matches.size > 200);
  });
  it("the files fit the board, and added images can be described the same way", () => {
    assert.equal(fs.statSync("public/details.bin").size, store.lib.boardSize * PARTS * DETAIL_DIM);
    const raw = fs.readFileSync("public/details-basis.bin");
    const b = readBasis(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer);
    const D = b.mean.length;
    assert.equal(b.axes.length, D * DETAIL_DIM);
    const grid = new Float32Array(PARTS * D).map((_, i) => b.mean[i % D] + Math.sin(i));
    const v = pack(project(grid, D, b), b.place);
    let n = 0;
    for (let k = 0; k < DETAIL_DIM; k++) n += v[k] ** 2;
    assert.ok(Math.abs(Math.sqrt(n) - 127) < 3);
  });
});

describe("sketches", () => {
  const cache = new Map<string, Source>();
  const load = async (key: string) => {
    const it = items.find((x) => x.id === partOf(key).ref)!;
    const px = new Uint8Array(await sharp(`public${it.thumb}`).flatten({ background: "#fff" }).resize(128, 128, { fit: "fill" }).ensureAlpha().raw().toBuffer());
    const small = await sharp(`public${it.thumb}`).flatten({ background: "#fff" }).resize(24, 24, { fit: "fill" }).ensureAlpha().raw().toBuffer();
    cache.set(key, { px, aspect: it.w / it.h, look: readLook(px, it.w / it.h), colours: readColours(small), photo: null, pw: 0, ph: 0, words: ["river & stone"] });
  };
  const pool = [id("155"), id("066"), id("026"), id("127")];
  before(() => Promise.all(pool.map(load)));

  it("every drawing program makes a clean vector file, for extreme genes too", () => {
    for (const rule of DRAWN) {
      for (const v of [0, 0.5, 1]) {
        const s = { ...firstLitter(pool, 1, 0.3)[0], rule, n: Object.fromEntries(GENES.map((g) => [g, v])) as Record<(typeof GENES)[number], number> };
        const pen = new SvgPen();
        drawMarks(pen, s, cache.get(pool[0])!, cache.get(pool[3])!);
        const svg = pen.toString();
        assert.ok(!/NaN|undefined|Infinity/.test(svg), rule);
        assert.ok(svg.length > 900, `${rule} ${v}: ${svg.length}`);
        assert.ok(!/& /.test(svg), "text is escaped");
      }
    }
  });
  it("ink can be told from the ground", () => {
    for (const s of cache.values()) for (const g of [0.1, 0.5, 0.75, 0.95]) {
      const c = inksOf(s.colours, g);
      assert.ok(Math.abs(c.ink[0] - c.ground[0]) > 0.4);
      assert.ok(Math.abs(c.accent[0] - c.ground[0]) > 0.2);
    }
  });
  it("a first litter shows different programs", () => {
    const l = firstLitter(pool, 10, 0.4);
    assert.equal(new Set(l.map((s) => s.rule)).size, 10);
    assert.ok(l.some((s) => isPhoto(s.rule)) && l.some((s) => !isPhoto(s.rule)));
    assert.ok(l.every((s) => GENES.every((g) => s.n[g] >= 0 && s.n[g] <= 1)));
  });
  it("children stay close when asked, and go far when asked", () => {
    const parents = firstLitter(pool, 2, 0.7);
    const gap = (far: number) => {
      const kids = litter(parents, pool, 60, far, 0.5);
      const d = kids.map((k) => Math.min(...parents.map((p) => GENES.reduce((s, g) => s + Math.abs(k.n[g] - p.n[g]), 0))));
      return { d: d.reduce((a, b) => a + b, 0) / d.length, other: kids.filter((k) => !parents.some((p) => p.rule === k.rule)).length };
    };
    const near = gap(0.05);
    const wild = gap(1);
    assert.ok(wild.d > near.d * 1.3, `${near.d} ${wild.d}`);
    assert.equal(near.other, 0);
    assert.ok(wild.other > 15);
    assert.ok(new Set(litter(parents, pool, 40, 0.2, 0.1).map((k) => k.rule)).size <= 2);
    assert.ok(RULES.length === 11);
  });
  it("a part of an image can be a parent", () => {
    assert.deepEqual(partOf(spot("a@b", 0.25, 0.5)), { ref: "a@b", at: [0.25, 0.5] });
    assert.deepEqual(partOf("plain"), { ref: "plain", at: null });
  });
});
