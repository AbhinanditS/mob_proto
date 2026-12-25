// The optional writing model. Without LLM_API_KEY the app works fully on the
// device and never calls this route after the first check. With a key, Grok
// writes the text of a direction from the source images and the measured words,
// puts taste observations into a line, and can make a picture from the prompt.
// It also runs the rounds of a study: ideas from the images, then one picture
// for each idea with the same images as references.
//
//   LLM_API_KEY      required, an xAI key
//   LLM_API_URL      default https://api.grok.com/v1
//   LLM_MODEL        default grok-4.7
//   LLM_IMAGE_MODEL  default grok-imagine-image-2.0; "off" disables pictures
//
// The key stays on the server. The client sends structured data, never a
// prompt for the text model, so this is not an open relay for the key.

import { FACETS } from "@/app/types";

export const runtime = "nodejs";
export const maxDuration = 60;

const KEY = process.env.LLM_API_KEY;
const URL_BASE = (process.env.LLM_API_URL ?? "https://api.grok.com/v1").replace(/\/$/, "");
const MODEL = process.env.LLM_MODEL ?? "grok-4.7";
const IMAGE_MODEL = process.env.LLM_IMAGE_MODEL ?? "grok-imagine-image-2.0";
const MAX_BODY = 4_000_000;
const MAX_IMAGES = 5;
const MAX_IDEAS = 8;

export function GET() {
  return Response.json({ write: !!KEY, picture: !!KEY && IMAGE_MODEL !== "off" });
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
const list = (v: unknown, n: number, max: number) => (Array.isArray(v) ? v.slice(0, n).map((x) => text(x, max)).filter(Boolean) : []);
const pictures = (v: unknown) =>
  (Array.isArray(v) ? v : []).filter((x): x is string => typeof x === "string" && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(x)).slice(0, MAX_IMAGES);

const str = (description: string) => ({ type: "string", description });
const DIRECTION_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["name", "description", "facets", "avoid"],
  properties: {
    name: str("Two or three plain words. No colon, no 'meets', no 'neo-'."),
    description: str("One sentence of at most 14 words that says what it looks like."),
    facets: {
      type: "object",
      additionalProperties: false,
      required: FACETS,
      properties: Object.fromEntries(FACETS.map((f) => [f, str(`${f}: one to three short comma-separated phrases a designer could act on`)])),
    },
    avoid: str("Up to three short comma-separated phrases"),
  },
};
const OBSERVE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["line"],
  properties: { line: str("One observation of at most 12 words about what the images share or where they disagree.") },
};

const WRITE_RULES = `You turn visual references into one creative direction that a designer can use.
You get the source images in order, each with its share of influence, the style words an image model measured, and slider settings chosen by the person.
"how" says what each image gives (form, material, colour or light, by number) and how they are joined. Keep to it: name the form from the image that gives the form, and the material from the one that gives the material. The result is one thing, not two things side by side.
Combining opposites is intentional: do not soften it or comment on it. Follow the shares, the sliders and the version leaning closely.
Describe only what can be seen or made: material, form, type, composition, light. Do not praise. Do not use words like "seamless", "vibrant" or "timeless".`;
const OBSERVE_RULES = `You help someone notice patterns in the images they keep. You get measured style words with strengths from -1 to 1, and pairs of opposites they keep equally.
Write one specific, neutral observation. Never describe the person, never give the taste a single label, never use the word "you" more than once.`;

// One round of options. Tests with an image model showed that a general request
// ("the shape of 1 in the material of 2") gives a copy of one image on top of
// the other. A specific idea gives a real combination, so that is what this asks for.
const IDEA_RULES = `You are the design partner of someone who collects images. They want to see many different things their images could become together. You propose options, they pick and steer.
You get the images in order. "refs" says for each one if it is a source or an option they picked earlier, what to take from it (an empty list means: what is strongest), and style words that a vision model measured. "make" is what they want to make; when it is empty you decide, and the options are different kinds of things. "note" is their direction in their own words, and it wins over everything else. "history" is the earlier rounds: what they asked for, what they picked and what they passed over. Do not repeat what they passed over.

An option is one specific idea that needs all the images:
- Something from one image does a job in the other: a structure, a subject, a material, a palette or a light. A bracelet and green hills: the ring stands on the land like a monument; or the hills are engraved into the metal plate. One image laid on, behind or inside the other is not an idea.
- It is one finished thing that a person can point at and name.
- Options differ in the idea, not only in colour or angle.
- With picked options: the first third stay close to them and apply the note. The others carry what the picks have in common into new ideas.

"title": two or three plain words that name the thing. "line": at most 14 plain words that say what comes from which image.
"prompt": three to six sentences for an image model, describing one picture. First the thing: what it is, its form, its material, how it is held or placed. Then the setting, the light and its direction, the colours of the thing and of the ground as separate named fields, then the crop. Describe what is seen. Never mention an image, a reference or a number. No brand names and no logos from the images. Letters only when the thing needs them: at most three words, in quotes.
"steer": four directions they could take next, two or three words each. Each one is a real fork for this set, such as "Less metal" or "Only type", not general advice.`;

const IDEAS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["ideas", "steer"],
  properties: {
    ideas: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["title", "line", "prompt"],
        properties: { title: str("Two or three plain words"), line: str("At most 14 words: what comes from which image"), prompt: str("Three to six sentences that describe one picture") },
      },
    },
    steer: { type: "array", items: str("Two or three words") },
  },
};

async function call(path: string, body: unknown, signal: AbortSignal) {
  const res = await fetch(`${URL_BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${KEY}` },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    console.error(`LLM ${path} ${res.status}:`, (await res.text()).slice(0, 500));
    throw new Error(`upstream ${res.status}`);
  }
  return res.json();
}

async function structured(rules: string, content: unknown[], name: string, schema: object, signal: AbortSignal) {
  const out = await call("/responses", {
    model: MODEL,
    reasoning: { effort: "low" },
    store: false,
    input: [{ role: "system", content: rules }, { role: "user", content }],
    text: { format: { type: "json_schema", name, schema } },
  }, signal);
  const message = (out.output ?? []).find((x: { type: string }) => x.type === "message");
  const part = message?.content?.find((x: { type: string }) => x.type === "output_text");
  if (!part) throw new Error("no text in the answer");
  return JSON.parse(part.text);
}

export async function POST(req: Request) {
  if (!KEY) return Response.json({ error: "not configured" }, { status: 501 });
  // Browsers send this header; other sites and plain scripts do not pass.
  const site = req.headers.get("sec-fetch-site");
  if (site !== "same-origin") return Response.json({ error: "forbidden" }, { status: 403 });
  const raw = await req.text();
  if (raw.length > MAX_BODY) return Response.json({ error: "too large" }, { status: 413 });
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "bad request" }, { status: 400 });
  }

  try {
    if (body.task === "direction") {
      const sources = (Array.isArray(body.sources) ? body.sources : []).slice(0, MAX_IMAGES).map((s) => ({ share: Math.round(Number(s?.share) || 0), words: list(s?.words, 8, 60) }));
      if (sources.length === 0) return Response.json({ error: "bad request" }, { status: 400 });
      const content: unknown[] = pictures(body.images).map((image_url) => ({ type: "input_image", image_url, detail: "low" }));
      content.push({
        type: "input_text",
        text: JSON.stringify({
          sources, measured: list(body.measured, 24, 60), palette: list(body.palette, 6, 40), sliders: text(body.sliders, 400), how: text(body.how, 400), tension: list(body.tension, 2, 60), keep: body.keep && typeof body.keep === "object" ? JSON.parse(text(JSON.stringify(body.keep), 1500) || "{}") : {},
        }),
      });
      return Response.json(await structured(WRITE_RULES, content, "direction", DIRECTION_SCHEMA, req.signal));
    }
    if (body.task === "ideas") {
      const images = pictures(body.images);
      if (images.length === 0) return Response.json({ error: "bad request" }, { status: 400 });
      const n = Math.min(MAX_IDEAS, Math.max(1, Math.round(Number(body.n)) || MAX_IDEAS));
      const refs = (Array.isArray(body.refs) ? body.refs : []).slice(0, images.length).map((r) => ({ is: text(r?.is, 20), title: text(r?.title, 60), take: list(r?.take, 6, 20), words: list(r?.words, 8, 60) }));
      const history = (Array.isArray(body.history) ? body.history : []).slice(-3).map((h) => ({ make: text(h?.make, 20), note: text(h?.note, 400), picked: list(h?.picked, 8, 200), passed: list(h?.passed, 8, 60) }));
      const content: unknown[] = images.map((image_url) => ({ type: "input_image", image_url, detail: "high" }));
      content.push({ type: "input_text", text: JSON.stringify({ options: n, refs, make: text(body.make, 20), note: text(body.note, 400), history }) });
      return Response.json(await structured(IDEA_RULES, content, "ideas", IDEAS_SCHEMA, req.signal));
    }
    if (body.task === "option" && IMAGE_MODEL !== "off") {
      const prompt = text(body.prompt, 3000);
      if (!prompt) return Response.json({ error: "bad request" }, { status: 400 });
      const refs = pictures(body.images);
      const shared = { model: IMAGE_MODEL, aspect_ratio: "3:4", response_format: "b64_json" };
      const out = refs.length
        ? await call("/images/edits", { ...shared, prompt: `${prompt}\n\nThis is one new picture. ${refs.length > 1 ? "The attached images are references" : "The attached image is a reference"} for look, form, material and colour. Leave out ${refs.length > 1 ? "their" : "its"} logos and lettering.`, images: refs.map((url) => ({ url, type: "image_url" })) }, req.signal)
        : await call("/images/generations", { ...shared, prompt }, req.signal);
      const b64 = out.data?.[0]?.b64_json;
      if (!b64) throw new Error("no image in the answer");
      return Response.json({ image: b64 });
    }
    if (body.task === "observe") {
      const content = [{ type: "input_text", text: JSON.stringify({ words: list(body.words, 24, 80), opposites: list(body.opposites, 6, 80) }) }];
      return Response.json(await structured(OBSERVE_RULES, content, "observation", OBSERVE_SCHEMA, req.signal));
    }
    if (body.task === "picture" && IMAGE_MODEL !== "off") {
      const prompt = text(body.prompt, 4000);
      if (!prompt) return Response.json({ error: "bad request" }, { status: 400 });
      const refs = pictures(body.images);
      const shared = { model: IMAGE_MODEL, aspect_ratio: "1:1", response_format: "b64_json" };
      const out = refs.length
        ? await call("/images/edits", { ...shared, prompt: `Use the images only as references for material, form, colour and light. Make one new image in this direction.\n\n${prompt}`, images: refs.map((url) => ({ url, type: "image_url" })) }, req.signal)
        : await call("/images/generations", { ...shared, prompt: `Make one image in this direction.\n\n${prompt}` }, req.signal);
      const b64 = out.data?.[0]?.b64_json;
      if (!b64) throw new Error("no image in the answer");
      return Response.json({ image: b64 });
    }
    return Response.json({ error: "bad request" }, { status: 400 });
  } catch (err) {
    if (req.signal.aborted) return new Response(null, { status: 499 });
    console.error("LLM request failed:", err);
    return Response.json({ error: "The writing model did not answer" }, { status: 502 });
  }
}
