// The style lexicon: the words the app can use to read an image and to write a
// creative direction, embedded with the same SigLIP2 text tower as search.
//
//   src/data/space.json (image vectors) + this word list
//     → src/data/lexicon.json   text vectors, and per-word mean and spread over the board
//     → public/atlas.webp       one 128 px cell per image, for instant drawing on a phone
//     → public/subjects.webp    where the subject is in each cell, from DINOv3
//
// Run: npm run lexicon  (npm run precompute runs it too)

import fs from "fs";
import path from "path";
import sharp from "sharp";
import { AutoModel, Tensor } from "@huggingface/transformers";
import { SUBJECT_GRID, SUBJECT_INPUT, refineMask, subjectInput, subjectMask } from "../src/lib/subject";
import { decodeHalf, dot, encodeHalf, normalize } from "../src/lib/vectors";
import { DINO_MODEL } from "../src/model";
import { embedTerms, loadCache, saveCache } from "./text-vectors";

const ROOT = process.cwd();
const SPACE = path.join(ROOT, "src", "data", "space.json");
const OUT = path.join(ROOT, "src", "data", "lexicon.json");
const ATLAS = path.join(ROOT, "public", "atlas.webp");
const SUBJECTS = path.join(ROOT, "public", "subjects.webp");
const CELL = 128;
const COLS = 16;

// [label used in prompts, modifier for names, noun for names]. An empty
// modifier or noun means the word is never used in that place.
type Entry = [string, string, string];

const FACETS: Record<string, Entry[]> = {
  material: [
    ["embossed paper", "Embossed", "Relief"], ["torn paper", "Torn", "Paper"], ["cardboard", "Cardboard", ""],
    ["brushed metal", "Brushed", "Metal"], ["liquid chrome", "Chrome", "Chrome"], ["frosted glass", "Frosted", "Glass"],
    ["clear glass", "Glass", "Glass"], ["translucent plastic", "Translucent", "Plastic"], ["matte plastic", "Moulded", "Plastic"],
    ["inflated vinyl", "Inflated", "Vinyl"], ["soft foam", "Soft", "Foam"], ["glazed ceramic", "Glazed", "Ceramic"],
    ["raw clay", "Clay", "Clay"], ["concrete", "Concrete", "Concrete"], ["stone", "Stone", "Stone"],
    ["wood grain", "Wooden", "Timber"], ["leather", "Leather", "Leather"], ["denim and woven fabric", "Woven", "Fabric"],
    ["knitted wool", "Knitted", "Knit"], ["wax seal", "Waxed", "Wax"], ["rubber", "Rubber", "Rubber"],
    ["ink on paper", "Inked", "Ink"], ["risograph print", "Grainy", "Riso"], ["film grain", "Grainy", "Film"],
    ["glowing screens", "Lit", "Screen"], ["holographic foil", "Iridescent", "Foil"], ["moss and leaves", "Mossy", "Moss"],
    ["water and liquid", "Liquid", "Liquid"], ["smoke and vapour", "Vaporous", "Haze"], ["flower petals", "Petalled", "Bloom"],
  ],
  form: [
    ["modular grid", "Modular", "Grid"], ["hard geometric shapes", "Geometric", "Geometry"], ["organic curves", "Organic", "Curve"],
    ["rounded corners", "Rounded", "Tile"], ["sharp angles", "Angular", "Angle"], ["concentric circles", "Concentric", "Orbit"],
    ["thin hairlines", "Fine", "Line"], ["dense repeating pattern", "Patterned", "Pattern"], ["halftone dots", "Halftone", "Dot"],
    ["soft blobs", "Blobby", "Blob"], ["layered cards", "Layered", "Stack"], ["folded planes", "Folded", "Fold"],
    ["square pixel blocks", "Pixel", "Pixel"], ["fluid waves", "Fluid", "Wave"], ["radial symmetry", "Radial", "Burst"],
    ["isometric volumes", "Isometric", "Volume"], ["cut fragments", "Fragmented", "Fragment"], ["smooth gradients", "Gradient", "Gradient"],
    ["knobs and dials", "Tactile", "Control"], ["fine ornament", "Ornate", "Ornament"], ["dark silhouettes", "Silhouetted", "Shadow"],
    ["loose brush marks", "Brushy", "Stroke"], ["cylinders and spheres", "Solid", "Form"], ["perforated edges", "Perforated", "Stamp"],
  ],
  type: [
    ["neo-grotesque sans type", "", ""], ["bold condensed type", "Loud", "Headline"], ["monospaced type", "Mono", "Mono"],
    ["pixel type", "Bitmap", "Bitmap"], ["high-contrast serif type", "Serif", "Serif"], ["script lettering", "Scripted", "Script"],
    ["blackletter", "Gothic", "Gothic"], ["dot matrix numerals", "Dotted", "Readout"], ["tiny technical labels", "Labelled", "Label"],
    ["oversized letters", "Oversized", "Letter"], ["hand lettering", "Hand-drawn", "Lettering"], ["rounded sans type", "", ""],
    ["chrome 3D letters", "Chrome", "Type"], ["Japanese characters", "", "Kanji"], ["no text at all", "Wordless", ""],
  ],
  composition: [
    ["single centred object", "Single", "Object"], ["generous negative space", "Open", "Space"], ["dense collage", "Dense", "Collage"],
    ["strict column layout", "Columnar", "Column"], ["asymmetric layout", "Offset", "Layout"], ["full-bleed image", "Full-bleed", "Field"],
    ["bento card layout", "Boxed", "Bento"], ["flat lay from above", "Flat", "Lay"], ["extreme close-up", "Macro", "Close-up"],
    ["scattered objects", "Scattered", "Scatter"], ["symmetrical layout", "Symmetrical", "Symmetry"], ["wide horizon", "Wide", "Horizon"],
    ["framed specimen", "Framed", "Specimen"], ["annotated diagram", "Annotated", "Diagram"], ["tiled contact sheet", "Tiled", "Index"],
    ["hand holding the object", "Handheld", "Gesture"],
  ],
  light: [
    ["soft studio light", "Soft", ""], ["hard flash", "Flash-lit", "Flash"], ["backlit glow", "Backlit", "Glow"],
    ["low-key darkness", "Dark", "Night"], ["high-key white", "White", "White"], ["golden hour light", "Golden", "Dusk"],
    ["overcast daylight", "Overcast", "Daylight"], ["neon light", "Neon", "Neon"], ["soft lens blur", "Blurred", "Blur"],
    ["long exposure streaks", "Streaked", "Streak"], ["specular highlights", "Glossy", "Gloss"], ["light leaks", "Leaking", "Leak"],
    ["flat even light", "Flat", ""], ["deep hard shadow", "Shadowed", "Shadow"], ["eclipse rim light", "Eclipsed", "Eclipse"],
    ["dappled sunlight", "Dappled", "Sunlight"],
  ],
  mood: [
    ["quiet and calm", "Quiet", "Calm"], ["playful", "Playful", "Play"], ["technical", "Technical", "System"],
    ["nostalgic", "Nostalgic", "Memory"], ["dreamy", "Dreamy", "Dream"], ["raw and gritty", "Raw", "Grit"],
    ["elegant", "Elegant", "Elegance"], ["surreal", "Surreal", "Mirage"], ["clinical", "Clinical", "Clinic"],
    ["warm and homely", "Warm", "Warmth"], ["ominous", "Ominous", "Omen"], ["energetic", "Restless", "Energy"],
    ["meditative", "Slow", "Stillness"], ["whimsical", "Whimsical", "Whimsy"], ["precise", "Precise", "Precision"],
    ["mysterious", "Veiled", "Enigma"], ["optimistic", "Bright", "Optimism"], ["ceremonial", "Ceremonial", "Ritual"],
    ["chaotic", "Chaotic", "Chaos"], ["romantic", "Tender", "Romance"], ["utilitarian", "Plain", "Utility"],
    ["cinematic", "Cinematic", "Cinema"],
  ],
  lineage: [
    ["Swiss modernism", "Swiss", "Modernism"], ["Bauhaus", "Bauhaus", "Bauhaus"], ["brutalism", "Brutalist", "Brutalism"],
    ["Y2K", "Y2K", "Y2K"], ["frutiger aero", "Aero", "Aero"], ["skeuomorphic interface design", "Skeuomorphic", "Interface"],
    ["Memphis design", "Memphis", "Memphis"], ["art deco", "Deco", "Deco"], ["mid-century modern", "Mid-century", "Modern"],
    ["Japanese minimalism", "Japanese", "Minimalism"], ["Scandinavian design", "Nordic", "Modern"], ["retro futurism", "Retrofuturist", "Futurism"],
    ["vaporwave", "Vaporwave", "Vaporwave"], ["cyberpunk", "Cyber", "Cyberpunk"], ["science fiction", "Sci-fi", "Fiction"],
    ["punk zine", "Punk", "Zine"], ["psychedelic art", "Psychedelic", "Psychedelia"], ["1990s computing", "Lo-fi", "Desktop"],
    ["Braun industrial design", "Functional", "Instrument"], ["Apple product design", "Machined", "Product"],
    ["scientific illustration", "Scientific", "Specimen"], ["folk art", "Folk", "Folk"], ["pop art", "Pop", "Pop"],
    ["glitch art", "Glitched", "Glitch"], ["generative art", "Generative", "Algorithm"], ["impressionism", "Impressionist", "Impression"],
    ["ukiyo-e woodblock print", "Woodblock", "Woodblock"], ["contemporary editorial design", "Editorial", "Editorial"],
    ["techwear", "Technical", "Techwear"], ["analogue audio equipment", "Analogue", "Hi-fi"],
  ],
  medium: [
    ["macro photograph", "Macro", "Macro"], ["landscape photograph", "Landscape", "Landscape"], ["portrait photograph", "Portrait", "Portrait"],
    ["product render", "Rendered", "Render"], ["3D illustration", "Dimensional", "Model"], ["vector illustration", "Flat", "Illustration"],
    ["oil painting", "Painterly", "Painting"], ["pencil line drawing", "Drawn", "Drawing"], ["pixel art", "Pixel", "Sprite"],
    ["mobile app interface", "Interface", "Interface"], ["web page", "Web", "Page"], ["printed poster", "Printed", "Poster"],
    ["packaging", "Packaged", "Package"], ["book cover", "Bound", "Cover"], ["postage stamps", "Stamped", "Postage"],
    ["stickers and labels", "Stickered", "Sticker"], ["business cards and stationery", "Stationery", "Stationery"],
    ["hardware device", "Hardware", "Device"], ["architectural photograph", "Architectural", "Architecture"],
    ["data visualisation", "Charted", "Chart"], ["icon set", "Iconic", "Icon"], ["mixed media collage", "Cut", "Collage"],
    ["character illustration", "Character", "Character"], ["car render", "Automotive", "Machine"], ["fashion photograph", "Fashion", "Fashion"],
    ["abstract painting", "Abstract", "Abstraction"],
  ],
};

// Directions in text space. "expression" and "abstraction" drive two sliders;
// the twelve below are the version directions. A slider moves words toward the
// text it is named after, so its effect comes from the model, not from a table.
const DIRECTIONS: Record<string, [string[], string[]]> = {
  expression: [["expressive bold exaggerated artwork", "loud maximalist design"], ["restrained subtle design", "quiet understated minimal design"]],
  abstraction: [["abstract experimental art", "unexpected surreal forms"], ["realistic photograph of an object", "literal ordinary product"]],
  minimal: [["minimal", "simple reduced design with empty space"], []],
  expressive: [["expressive", "bold energetic artwork"], []],
  organic: [["organic", "natural flowing biological forms"], []],
  geometric: [["geometric", "precise shapes and grids"], []],
  futuristic: [["futuristic", "advanced science fiction technology"], []],
  playful: [["playful", "fun toy-like colourful design"], []],
  soft: [["soft and pastel", "gentle blurred glowing light"], []],
  raw: [["raw and rough", "gritty photocopied punk zine"], []],
  retro: [["retro", "vintage halftone print from the 1970s"], []],
  dark: [["dark", "moody black scene with one light"], []],
  pattern: [["repeating pattern", "ornamental textile pattern"], []],
  luxe: [["luxurious", "polished gold and dark precious materials"], []],
};

// Opposites used to notice contradictions in what someone keeps.
const AXES: [string, string][] = [
  ["sparse empty composition", "dense crowded composition"],
  ["organic natural forms", "hard geometric forms"],
  ["analogue handmade print", "digital screen interface"],
  ["warm nostalgic vintage", "cold futuristic technology"],
  ["dark black image", "bright white image"],
  ["playful and silly", "serious and precise"],
];
const AXIS_NAMES: [string, string][] = [
  ["sparse", "dense"], ["organic", "geometric"], ["analogue", "digital"], ["nostalgic", "futuristic"], ["dark", "bright"], ["playful", "precise"],
];

const mean = (vs: Float32Array[]) => {
  const out = new Float32Array(vs[0].length);
  for (const v of vs) for (let i = 0; i < out.length; i++) out[i] += v[i] / vs.length;
  return out;
};
const round = (x: number, p = 1e5) => Math.round(x * p) / p;

function boardStats(images: Float32Array[], v: Float32Array): [number, number] {
  const s = images.map((im) => dot(im, v));
  const m = s.reduce((a, b) => a + b, 0) / s.length;
  const sd = Math.sqrt(s.reduce((a, b) => a + (b - m) ** 2, 0) / s.length);
  return [round(m), round(Math.max(sd, 1e-4))];
}

async function atlas(thumbs: string[]) {
  const rows = Math.ceil(thumbs.length / COLS);
  const cells = await Promise.all(
    thumbs.map(async (t, i) => ({
      // Stretched to a square cell: the quad that shows it restores the aspect.
      input: await sharp(path.join(ROOT, "public", t)).flatten({ background: "#ffffff" }).resize(CELL, CELL, { fit: "fill" }).png().toBuffer(),
      left: (i % COLS) * CELL,
      top: Math.floor(i / COLS) * CELL,
    }))
  );
  await sharp({ create: { width: COLS * CELL, height: rows * CELL, channels: 3, background: "#ffffff" } })
    .composite(cells)
    .webp({ quality: 74 })
    .toFile(ATLAS);
  console.log(`Wrote ${ATLAS} (${(fs.statSync(ATLAS).size / 1e3).toFixed(0)} KB)`);
}

// Patch masks are cached, because the vision model takes about two seconds an
// image.
async function patchMasks(thumbs: string[]): Promise<Float32Array[]> {
  const cache = loadCache("subjects");
  const key = (t: string) => `${DINO_MODEL}|${SUBJECT_INPUT}|${t}`;
  const missing = thumbs.filter((t) => !cache[key(t)]);
  if (missing.length > 0) {
    console.log(`Finding the subject of ${missing.length} images…`);
    const model = await AutoModel.from_pretrained(DINO_MODEL, { dtype: "q4" });
    const N = SUBJECT_INPUT;
    for (const [k, t] of missing.entries()) {
      const px = await sharp(path.join(ROOT, "public", t)).flatten({ background: "#ffffff" }).removeAlpha().resize(N, N, { fit: "fill" }).raw().toBuffer();
      const out = await model({ pixel_values: new Tensor("float32", subjectInput(px, 3), [1, 3, N, N]) });
      const h = out.last_hidden_state;
      cache[key(t)] = encodeHalf(subjectMask(h.data as Float32Array, h.dims[2]));
      if ((k + 1) % 25 === 0 || k === missing.length - 1) {
        console.log(`  ${k + 1}/${missing.length}`);
        saveCache("subjects", cache);
      }
    }
  }
  return thumbs.map((t) => decodeHalf(cache[key(t)]));
}

async function subjects(thumbs: string[]) {
  const patches = await patchMasks(thumbs);
  const rows = Math.ceil(thumbs.length / COLS);
  const cells = await Promise.all(
    thumbs.map(async (t, i) => {
      const px = await sharp(path.join(ROOT, "public", t)).flatten({ background: "#ffffff" }).resize(CELL, CELL, { fit: "fill" }).ensureAlpha().raw().toBuffer();
      const mask = Buffer.from(refineMask(px, CELL, patches[i].length === SUBJECT_GRID ** 2 ? patches[i] : null));
      return {
        input: await sharp(mask, { raw: { width: CELL, height: CELL, channels: 1 } }).png().toBuffer(),
        left: (i % COLS) * CELL,
        top: Math.floor(i / COLS) * CELL,
      };
    })
  );
  await sharp({ create: { width: COLS * CELL, height: rows * CELL, channels: 3, background: "#000000" } })
    .composite(cells)
    .webp({ quality: 60 })
    .toFile(SUBJECTS);
  console.log(`Wrote ${SUBJECTS} (${(fs.statSync(SUBJECTS).size / 1e3).toFixed(0)} KB)`);
}

export async function buildLexicon() {
  const space = JSON.parse(fs.readFileSync(SPACE, "utf8"));
  const images: Float32Array[] = space.items.map((it: { siglip: string }) => {
    const v = decodeHalf(it.siglip);
    normalize(v);
    return v;
  });

  const entries = Object.entries(FACETS).flatMap(([facet, list]) => list.map((e) => ({ facet, e })));
  const labels = entries.map(({ e }) => e[0]);
  const vectors = await embedTerms(labels);
  const terms = entries.map(({ facet, e }, i) => {
    const [m, sd] = boardStats(images, vectors[i]);
    return { label: e[0], mod: e[1], noun: e[2], facet, m, sd, v: encodeHalf(vectors[i]) };
  });

  // Each direction is stored as its effect on every word: the z-scored cosine
  // between the word and the direction, so the browser needs no text model.
  const pull: Record<string, number[]> = {};
  const wordMean = mean(vectors);
  for (const [name, [pos, neg]] of Object.entries(DIRECTIONS)) {
    const p = mean(await embedTerms(pos));
    const n = neg.length ? mean(await embedTerms(neg)) : wordMean;
    const dir = p.map((x, i) => x - n[i]) as Float32Array;
    normalize(dir);
    const s = vectors.map((v) => dot(v, dir));
    const m = s.reduce((a, b) => a + b, 0) / s.length;
    const sd = Math.sqrt(s.reduce((a, b) => a + (b - m) ** 2, 0) / s.length);
    pull[name] = s.map((x) => round((x - m) / sd, 100));
  }

  const poles = await embedTerms(AXES.flat());
  const axes = AXES.map((_, i) => {
    const dir = poles[i * 2 + 1].map((x, d) => x - poles[i * 2][d]) as Float32Array;
    normalize(dir);
    const [m, sd] = boardStats(images, dir);
    return { a: AXIS_NAMES[i][0], b: AXIS_NAMES[i][1], m, sd, v: encodeHalf(dir) };
  });

  fs.writeFileSync(OUT, JSON.stringify({ terms, pull, axes }));
  console.log(`Wrote ${OUT}: ${terms.length} words (${(fs.statSync(OUT).size / 1e3).toFixed(0)} KB)`);
  const thumbs: string[] = space.items.map((it: { thumb: string }) => it.thumb);
  await atlas(thumbs);
  await subjects(thumbs);
}

if (process.argv[1]?.endsWith("lexicon.ts")) {
  buildLexicon().catch((err) => {
    console.error("Lexicon failed:", err);
    process.exit(1);
  });
}
