// Rounds of options: what the models are asked, and what the server lets through.

import assert from "node:assert/strict";
import { afterEach, before, describe, it } from "node:test";
import { store } from "../src/app/store";
import { briefOf, historyOf, MAX_REFS, refsOf, studies, wordsOnly, type Option, type Round, type Study } from "../src/app/study";

const option = (id: string): Option => ({ id, title: `T ${id}`, line: `line ${id}`, prompt: `prompt ${id}`, state: "done" });
const round = (id: string, options: string[], over: Partial<Round> = {}): Round => ({ id, t: 0, make: "any", note: "", picks: [], state: "open", steer: [], options: options.map(option), ...over });
const study = (over: Partial<Study> = {}): Study => ({ id: "s", sources: ["a", "b"], takes: {}, make: "any", note: "", picks: [], rounds: [], kept: {}, ...over });

describe("a round", () => {
  it("starts from the picks and still sees the sources", () => {
    assert.deepEqual(refsOf(study({ picks: ["p1", "p2"] })).map((r) => r.id), ["p1", "p2", "a", "b"]);
  });
  it("never sends more images than the model takes", () => {
    const refs = refsOf(study({ sources: ["a", "b", "c", "d", "e"], picks: ["1", "2", "3", "4"] }));
    assert.equal(refs.length, MAX_REFS);
    assert.deepEqual(refs.map((r) => r.id), ["2", "3", "4", "a", "b"]);
  });
  it("tells what was picked and passed over in each round", () => {
    const h = historyOf(study({ rounds: [round("r1", ["1", "2", "3"], { note: "calm" }), round("r2", ["4", "5"], { picks: ["2"], make: "pack" })], picks: ["5"] }));
    assert.deepEqual(h[0], { make: "", note: "calm", picked: ["T 2: line 2"], passed: ["T 1", "T 3"] });
    assert.deepEqual(h[1], { make: "Pack", note: "", picked: ["T 5: line 5"], passed: ["T 4"] });
  });
  it("describes colour and mood in words, and shows an image for everything else", () => {
    assert.equal(wordsOnly(["colour"]), true);
    assert.equal(wordsOnly(["colour", "mood"]), true);
    assert.equal(wordsOnly(["colour", "layout"]), false);
    assert.equal(wordsOnly([]), false);
    assert.equal(wordsOnly(undefined), false);
  });
  it("can be taken to another tool as text", () => {
    const text = briefOf(study({ make: "poster", takes: { a: ["layout", "type"] }, note: " no  lettering " }), (r) => (r === "b" ? ["moss"] : []));
    assert.match(text, /^Make one poster from the 2 attached images\./);
    assert.match(text, /Image 1: take only the layout, type\./);
    assert.match(text, /Image 2: take what is strongest \(moss\)\./);
    assert.match(text, /Direction: no lettering$/);
  });
});

describe("studies", () => {
  it("the same images lead back to the same study, in any order", () => {
    const s = studies.open(["x", "y"]);
    assert.equal(studies.open(["y", "x"]).id, s.id);
    assert.notEqual(studies.open(["x"]).id, s.id);
  });
  it("a suggestion is added to the text and taken out again", () => {
    const s = studies.open(["q", "w"]);
    studies.say(s.id, "At night");
    studies.say(s.id, "Less metal");
    assert.equal(studies.get(s.id)!.note, "At night, Less metal");
    studies.say(s.id, "At night");
    assert.equal(studies.get(s.id)!.note, "Less metal");
  });
  it("only a drawn option can be picked", () => {
    const s = studies.open(["n", "m"]);
    studies.change(s.id, () => ({ rounds: [{ ...round("r", ["1", "2"]), options: [option("1"), { ...option("2"), state: "wait" }] }] }));
    studies.pick(s.id, "1");
    studies.pick(s.id, "2");
    assert.deepEqual(studies.get(s.id)!.picks, ["1"]);
  });
});

describe("a third image on a direction", () => {
  it("gets something to give", () => {
    const [a, b, c] = store.lib.items.slice(0, 3).map((it) => it.id);
    const [oa, ob, oc] = [a, b, c].map((id, i) => store.place(id, i * 200, 0));
    const dir = store.object(store.combine([oa, ob], 0, 0)!)!.ref;
    store.absorb(dir, oc);
    const v = store.current(dir)!;
    const roles = store.lib.roles(store.doc, v);
    assert.equal(v.sources.length, 3);
    assert.ok(Object.values(roles).includes(c));
    assert.notEqual(roles.form, roles.matter);
  });
});

describe("the server route", () => {
  const real = globalThis.fetch;
  let POST: (r: Request) => Promise<Response>;
  let sent: { url: string; body: Record<string, unknown> }[] = [];
  const png = "data:image/png;base64,iVBORw0KGgo=";
  const ask = (body: unknown, site = "same-origin") => POST(new Request("http://x/api/llm", { method: "POST", headers: { "sec-fetch-site": site }, body: JSON.stringify(body) }));
  const answer = (o: unknown) => {
    sent = [];
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      sent.push({ url: String(url), body: JSON.parse(String(init.body)) });
      return Response.json(o);
    }) as typeof fetch;
  };
  before(async () => {
    process.env.LLM_API_KEY = "test";
    ({ POST } = await import("../src/app/api/llm/route"));
  });
  afterEach(() => void (globalThis.fetch = real));

  it("asks for ideas with every image and the direction", async () => {
    answer({ output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ ideas: [], steer: [] }) }] }] });
    const res = await ask({ task: "ideas", n: 99, images: [png, png, "http://elsewhere/x.png"], refs: [{ is: "source", take: ["colour"] }, { is: "source" }], note: "calm" });
    assert.equal(res.status, 200);
    const content = (sent[0].body.input as { content: { type: string; text?: string }[] }[])[1].content;
    assert.equal(content.filter((c) => c.type === "input_image").length, 2);
    const text = JSON.parse(content.at(-1)!.text!);
    assert.equal(text.options, 8);
    assert.equal(text.note, "calm");
    assert.deepEqual(text.refs[0].take, ["colour"]);
  });
  it("draws an option from up to five references", async () => {
    answer({ data: [{ b64_json: "AAAA" }] });
    const res = await ask({ task: "option", prompt: "A tin.", images: Array(9).fill(png) });
    assert.deepEqual(await res.json(), { image: "AAAA" });
    assert.match(sent[0].url, /\/images\/edits$/);
    assert.equal((sent[0].body.images as unknown[]).length, 5);
    assert.match(String(sent[0].body.prompt), /^A tin\./);
  });
  it("refuses other sites and empty requests", async () => {
    answer({});
    assert.equal((await ask({ task: "option", prompt: "x" }, "cross-site")).status, 403);
    assert.equal((await ask({ task: "option", prompt: "" })).status, 400);
    assert.equal((await ask({ task: "ideas", images: [] })).status, 400);
    assert.equal(sent.length, 0);
  });
});
