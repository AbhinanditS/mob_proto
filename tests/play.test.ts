// Field, Detail and Breed: what they compute, without a screen.

import assert from "node:assert/strict";
import fs from "node:fs";
import { after, before, describe, it } from "node:test";
import sharp from "sharp";
import motifs from "../src/data/motifs.json";
import { DETAIL_DIM, DETAIL_GRID, PARTS, pack, project, readBasis } from "../src/lib/details";
import { readColours } from "../src/app/colour";
import { TERMS } from "../src/app/lexicon";
import { readLook } from "../src/app/look";
import { measure, places, Q } from "../src/app/measure";
import { cut, inside, relax, site, soften, type Site } from "../src/app/play/cells";
import { breeding, firstLitter, HOLD, litter, palettesOf, partOf, series, spot } from "../src/app/play/breed";
import { DRAWN, drawMarks, FAMILIES, GENES, genesOf, inksOf, isPhoto, nameOfRule, RULES, SvgPen, type Source } from "../src/app/play/sketch";
import { bestIn, compare, type Board } from "../src/app/play/parts";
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

describe("parts", () => {
  const wall = new Wall();
  let board: Board;
  before(async () => {
    const real = globalThis.fetch;
    globalThis.fetch = (async (u: string) => new Response(fs.readFileSync(`public${u}`))) as typeof fetch;
    await wall.load(() => {});
    globalThis.fetch = real;
    board = (wall as unknown as { board: () => Board }).board();
    wall.resize({ x: 0, y: 0, w: 1200, h: 700 });
  });
  const top = (n: string, x: number, y: number, r: number, count: number) => {
    const f = compare({ ref: id(n), x, y, r }, board)!;
    return items.map((it, i) => ({ n: it.id.slice(0, 3), s: bestIn(f, i, r).score })).filter((m) => m.n !== n).sort((a, b) => b.s - a.s).slice(0, count).map((m) => m.n);
  };
  const run = () => wall.step(1 / 60, play.doc);
  const shown = () => (wall as unknown as { tiles: { ref: string; w: { to: number }; x: { to: number }; y: { to: number } }[] }).tiles.filter((t) => t.w.to > 1);

  it("an eye finds the other eyes, a pressed logo finds pressed marks, a ring finds rings", () => {
    assert.deepEqual(top("157", 0.45, 0.42, 0.14, 3).sort(), ["048", "049", "153"]);
    const pressed = top("006", 0.5, 0.5, 0.1, 10);
    assert.ok(["156", "031", "192", "131", "161", "151", "155"].filter((n) => pressed.includes(n)).length >= 6, pressed.join());
    assert.ok(top("151", 0.5, 0.45, 0.2, 4).includes("018"));
  });
  it("finds the same arrangement at another size, and says which", () => {
    const G = DETAIL_GRID;
    // Nine soft spots around a middle, `step` apart.
    const image = (cx: number, cy: number, step: number) => {
      const b = new Int8Array(PARTS * DETAIL_DIM);
      for (let y = 0; y < G; y++) {
        for (let x = 0; x < G; x++) {
          const v = Array.from({ length: DETAIL_DIM }, (_, k) => (k > 8 ? (k === 9 ? 0.25 : 0) : Math.exp(-3 * (((x - cx) / step - ((k % 3) - 1)) ** 2 + ((y - cy) / step - (Math.floor(k / 3) - 1)) ** 2))));
          const n = Math.hypot(...v);
          b.set(v.map((q) => Math.round((q / n) * 127)), (y * G + x) * DETAIL_DIM);
        }
      }
      return b;
    };
    const two: Board = { ids: ["a", "b"], aspect: [1, 1], bytes: [image(10, 10, 2), image(6, 12, 3.2)] };
    const r = 2 / G / 0.62;
    const f = compare({ ref: "a", x: 10.5 / G, y: 10.5 / G, r }, two)!;
    const m = bestIn(f, 1, r);
    assert.ok(Math.abs(m.x - 6.5 / G) < 0.06 && Math.abs(m.y - 12.5 / G) < 0.06, JSON.stringify(m));
    assert.ok(m.r > r * 1.4);
  });
  it("yes makes a part wider, no takes a likeness out", () => {
    play.clear();
    wall.start({ ref: id("006"), x: 0.5, y: 0.5, r: 0.12 });
    run();
    const p = () => play.part!;
    const sure = (n: string) => wall.found.get(p().id)!.sure[items.findIndex((it) => it.id === id(n))];
    const before = sure("151");
    wall.answer(id("161"), true);
    wall.answer(id("156"), true);
    run();
    assert.equal(p().yes.length, 3);
    assert.ok(sure("151") > before, `${before} ${sure("151")}`);
    assert.ok(sure("002") > 0);
    wall.answer(id("002"), false);
    run();
    assert.equal(sure("002"), 0);
    assert.ok(!shown().some((t) => t.ref === id("002")));
    wall.answer(id("161"), true);
    assert.equal(p().yes.length, 2, "a second yes takes the example back");
    const no = p().no.length;
    wall.answer(id("156"), true);
    wall.answer(id("156"), false);
    assert.equal(p().no.length, no + 1, "taken back first, and crossed out only after that");
    wall.answer(id("156"), true);
    wall.answer(id("161"), true);
  });
  it("examples are large, and no two images share a place", () => {
    run();
    const t = shown();
    const big = t.filter((q) => play.part!.yes.some((s) => s.ref === q.ref));
    const small = t.find((q) => !big.includes(q))!;
    assert.ok(big.every((q) => q.w.to > small.w.to * 1.9));
    for (const a of t) for (const b of t) if (a !== b) assert.ok(Math.abs(a.x.to - b.x.to) >= (a.w.to + b.w.to) / 2 || Math.abs(a.y.to - b.y.to) >= (a.w.to + b.w.to) / 2);
  });
  it("what is not sure stands apart, below the rest, and asks for an answer", () => {
    run();
    const t = shown() as unknown as { ref: string; ask: string; y: { to: number }; h: { to: number } }[];
    const line = (wall as unknown as { label: { y: number } | null }).label!;
    assert.ok(line);
    const maybe = t.filter((q) => q.ask === "both");
    assert.ok(maybe.length > 2 && maybe.every((q) => q.y.to - q.h.to / 2 > line.y));
    assert.ok(t.filter((q) => q.ask !== "both").every((q) => q.y.to + q.h.to / 2 < line.y));
  });
  it("a detail is only looked at until it is kept", () => {
    play.clear();
    wall.start({ ref: id("006"), x: 0.5, y: 0.5, r: 0.12 });
    assert.equal(play.kept.length, 0);
    play.back();
    assert.equal(play.parts.length, 0, "a step back lets it go");
    assert.equal(play.look, "wall");
    wall.start({ ref: id("006"), x: 0.5, y: 0.5, r: 0.12 });
    play.keepPart(play.active!);
    wall.start({ ref: id("151"), x: 0.5, y: 0.45, r: 0.2 });
    wall.start({ ref: id("157"), x: 0.45, y: 0.42, r: 0.14 });
    assert.equal(play.parts.length, 2, "a new look takes the place of the last one");
    play.show("both");
    assert.equal(play.look, "wall", "one kept detail cannot be combined");
  });
  const keep = (n: string, x: number, y: number, r: number) => {
    wall.start({ ref: id(n), x, y, r });
    play.keepPart(play.active!);
  };
  it("two parts together put the images that have both first", () => {
    play.clear();
    keep("006", 0.5, 0.5, 0.12);
    keep("151", 0.5, 0.45, 0.2);
    play.show("both");
    run();
    const order = shown().sort((a, b) => a.y.to - b.y.to || a.x.to - b.x.to).map((t) => t.ref.slice(0, 3));
    assert.ok(order.slice(0, 7).includes("161"), order.slice(0, 7).join());
    assert.ok(play.together > 0);
  });
  it("the path goes from the first part to the last, one image at a time", () => {
    play.clear();
    keep("157", 0.45, 0.42, 0.14);
    keep("026", 0.5, 0.4, 0.2);
    play.show("between");
    run();
    const path = (wall as unknown as { path: string[] }).path.map((r) => r.slice(0, 3));
    assert.equal(path[0], "157");
    assert.equal(path[path.length - 1], "026");
    assert.equal(new Set(path).size, path.length);
    assert.ok(path.length >= 18 && path.length <= 29, String(path.length));
    const at = (n: string) => path.indexOf(n) / path.length;
    assert.ok(["049", "048", "153"].every((n) => at(n) >= 0 && at(n) < 0.35));
    play.clear();
  });
  it("the field follows the parts, and a changed image list is noticed", () => {
    keep("157", 0.45, 0.42, 0.14);
    run();
    const s = items.map((_, i) => play.score(i, play.faders()));
    const best = s.map((v, i) => [v, items[i].id.slice(0, 3)] as const).sort((a, b) => b[0] - a[0]).slice(0, 4).map((q) => q[1]);
    assert.ok(["157", "048", "049", "153"].every((n) => best.includes(n)), best.join());
    const rev = store.lib.rev;
    store.lib.addUnread("u-test", "x.png", 10, 10);
    assert.ok(store.lib.rev > rev);
    run();
    assert.equal(wall.found.get(play.kept[0].id)!.sure.length, items.length + 1);
    play.clear();
  });
  it("the files fit the board, and added images can be described the same way", () => {
    assert.equal(fs.statSync("public/details.bin").size, store.lib.boardSize * PARTS * DETAIL_DIM);
    assert.ok(motifs.length >= 20 && motifs.every((m) => m.in[0] === m.i && m.in.length >= 4 && m.in.every((i) => i < store.lib.boardSize)));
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
  const real = store.lib.coloursOf;
  before(async () => {
    await Promise.all(pool.map(load));
    // In the browser the colours are read from the atlas.
    store.lib.coloursOf = (ref) => cache.get(ref)?.colours;
  });
  after(() => void (store.lib.coloursOf = real));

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
    const free = { colour: false, program: false, image: false };
    const parents = firstLitter(pool, 2, 0.7, free);
    const gap = (far: number) => {
      const kids = litter(parents, pool, 60, far, 0.5, free);
      const d = kids.map((k) => Math.min(...parents.map((p) => GENES.reduce((s, g) => s + Math.abs(k.n[g] - p.n[g]), 0))));
      return { d: d.reduce((a, b) => a + b, 0) / d.length, other: kids.filter((k) => !parents.some((p) => p.rule === k.rule)).length };
    };
    const near = gap(0.05);
    const wild = gap(1);
    assert.ok(wild.d > near.d * 1.3, `${near.d} ${wild.d}`);
    assert.equal(near.other, 0);
    assert.ok(wild.other > 15);
    assert.ok(new Set(litter(parents, pool, 40, 0.2, 0.1).map((k) => k.rule)).size <= 2);
  });
  it("every program has a name, a family and things to change", () => {
    assert.equal(RULES.length, 28);
    assert.equal(new Set(RULES.map(nameOfRule)).size, 28);
    assert.deepEqual([...FAMILIES.flatMap((f) => f.rules)].sort(), [...RULES].sort());
    for (const r of RULES) assert.ok(genesOf(r).length >= 6, r);
  });
  it("what is held stays the same on a page, and in its children", () => {
    const same = (l: ReturnType<typeof firstLitter>, f: (s: (typeof l)[number]) => unknown) => new Set(l.map((s) => JSON.stringify(f(s)))).size === 1;
    const l = firstLitter(pool, 12, 0.4);
    assert.ok(HOLD.colour && same(l, (s) => [s.inks, s.n.margin, s.n.tone]));
    assert.ok(same(litter(l.slice(0, 3), pool, 12, 1, 0.2), (s) => [s.inks, s.n.margin, s.n.tone]));
    const p = { colour: false, program: true, image: false };
    assert.ok(same(firstLitter(pool, 12, 0.4, p), (s) => s.rule));
    assert.ok(same(litter(l.slice(0, 1), pool, 12, 1, 0.2, p), (s) => s.rule));
    const i = { colour: false, program: false, image: true };
    assert.ok(same(firstLitter(pool, 12, 0.4, i), (s) => s.form));
    assert.ok(same(litter(l.slice(0, 1), pool, 12, 1, 0.2, i), (s) => s.form));
  });
  it("palettes differ, and all can be read", () => {
    const all = palettesOf(pool);
    assert.ok(all.length >= 6);
    for (const { key, inks } of all) assert.ok(Math.abs(inks.ink[0] - inks.ground[0]) > 0.4, key);
  });
  it("a set is one recipe on different images", () => {
    const [s] = firstLitter(pool, 1, 0.3);
    const l = series(s, pool);
    assert.deepEqual(l.map((q) => q.form), pool);
    assert.ok(l.every((q) => q.rule === s.rule && q.seed === s.seed && q.inks === s.inks && q.n.grain === s.n.grain));
  });
  it("a change of shared colours reaches the page, a change of shape only one sketch", () => {
    breeding.pool = pool;
    breeding.hold = { ...HOLD };
    breeding.litters = [firstLitter(pool, 4, 0.6)];
    const [a, b] = breeding.now;
    const inks = palettesOf(pool)[1].inks;
    breeding.edit(a.id, { inks, n: { grain: 0.123, margin: 0.9 } });
    assert.ok(breeding.now.every((s) => s.inks === inks && s.n.margin === 0.9));
    assert.equal(breeding.now[0].n.grain, 0.123);
    assert.equal(breeding.now[1].n.grain, b.n.grain);
    breeding.hold = { ...HOLD, colour: false };
    breeding.edit(a.id, { n: { margin: 0 } });
    assert.equal(breeding.now[1].n.margin, 0.9);
  });
  it("a part of an image can be a parent", () => {
    assert.deepEqual(partOf(spot("a@b", 0.25, 0.5, 0.1)), { ref: "a@b", at: [0.25, 0.5, 0.1] });
    assert.deepEqual(partOf("a@0.250,0.500"), { ref: "a", at: [0.25, 0.5, 0.15] }, "sketches saved before parts had a size");
    assert.deepEqual(partOf("plain"), { ref: "plain", at: null });
  });
});
