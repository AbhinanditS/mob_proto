# River

River is a table for images on your phone. You put images together, see many options for what they could become, pick, and say where to go next.

## What you can do

| Gesture | Result |
| --- | --- |
| Tap or click an image in the tray | It goes to the table. A second tap takes it off. The tray stays open. |
| Hold an image in the tray, then drag | It lifts out, and the tray closes when you cross its edge. With a mouse, pull the image over the edge. |
| Drag | Move. Hold near the edge to move the table. |
| Tap one or more images | Select. The dock changes to fit the selection. |
| Hold on empty space, then draw | Select with a lasso. |
| Two fingers on an image | Size and turn it. |
| Two fingers on the table | Zoom. |
| Double tap | Open large. A video plays. |
| Put two images side by side | A liquid link forms. Pull them apart to break it. Drag or tap the link to use the group. |
| Select images, then **Options** | A page of options made from those images. |
| Press one image onto another and hold | Options for the two. Without a Grok key: the blend on the device. |
| Press an image onto a direction and hold | It becomes one more source (up to five). |
| Drag a source nearer to its direction | It gets more influence. Drag it far away to take it out. |
| Slide along the filmstrip | The tile morphs through every version. Let go to stay. |
| **Mix** | Nine ways to join the same images, already rendered. Tap one. |
| **Vary** | Six versions appear around the tile, and six more with the round arrow. Tap to choose, drag one onto another to combine them, drag one away to make it a new direction. |
| **Use** | The direction on eleven real pieces. Swipe through them, move the sliders, type your own title. |
| **Take** | Save a piece, the artwork, the cut-out or the material as PNG. Copy CSS variables, a Tailwind theme, JSON tokens or the prompt. |
| Pull the dock up | The tray opens, or the text of the selected direction. |

The tray has six arrangements: a spiral you can pull along, a wall, a 3D cloud with cluster names, a colour map, your taste, and saved things. Search works with words. You can add your own images and videos.

On a computer, use the wheel to move, Ctrl and wheel to zoom, Enter for options, Delete to remove, and Ctrl or Cmd Z to undo.

## Three kinds of relationship

River keeps these apart, and draws them differently:

- What the model finds alike: thin lines from the selected image, and the distance between two images in the dock.
- What you put together: the liquid link.
- What you asked for: a direction.

A large distance is information, not a reason to refuse. Any images can be combined.

## Options

This is the main path: see many options, pick, say what should change, and go again.

1. Select one to five images and open Options. Under each image you can say what to take from it: layout, subject, colour, material, type or mood. Nothing chosen means everything.
2. Choose what to make, write a direction, or leave both open. "Show 8" starts a round.
3. Tap the options you like. The next round starts from them and from your words. The row above the text has suggestions for this set of images.
4. Close the page. The options you picked come to the table as images, and you can use them like any other image. Their Options button leads back to the page.

Each round has two steps (`src/app/study.ts`, `src/app/api/llm/route.ts`). A writing model looks at the images and proposes eight ideas. An image model then draws each idea with the same images as references. The first step matters most. In tests, a general request ("the shape of 1, the material of 2") gave a copy of one image on top of the other. One specific idea ("the bracelet stands on the hills like a monument") gave a real combination.

The model also gets the earlier rounds: your words, what you picked and what you passed over. An image from which you take only colour or mood is described in words and not sent to the image model, because the picture would bring its subject along.

Options need a Grok key (see below). Without one, the page still collects the direction, and "Prompt" copies it for another image tool.

## The blend on the device

Without a key, or from a direction you made earlier, River joins images with a shader.

Each image gives something: its form, its material, its colour or its light. River decides who gives what from what it measures, and the roles can be changed with a tap.

- The form is the subject of an image. The DINOv3 model that already reads the images also shows where the subject is (`src/lib/subject.ts`): patches of one object point the same way, so the picture can be cut in two. The mask then follows the pixels.
- The material is the square of an image that is most like a surface (`src/app/look.ts`). A page of text is a poor material, so only its soft colours are used.

The nine ways to mix make one surface out of form and material: Press, Wear, Window, Ink, Glass, Weave, Mosaic, Tint and Split. A shader does this from the pixels of the sources (`src/app/engine/shaders.ts`). It is not a generated picture. All values are continuous, so any mix or version morphs into any other.

River starts with the mix that fits the pair by simple rules. Those rules are only a little better than chance, so all nine are always shown.

## The words and the sliders

Everything here runs on the device, and nothing is hard-coded per image.

The words come from a lexicon of 179 style words in eight facets (`scripts/lexicon.ts`). Each word is embedded with the SigLIP2 text model, and each image is scored against each word. The words for the material come mostly from the image that gives the material, and so on. The sliders are operations on those scores (`src/app/synth.ts`) and on the surface at the same time:

- Blend is the weight of each source.
- Cohesion goes from own colours to one shared palette and light, and from "the loudest source wins" to "all sources must agree".
- Contrast rewards or removes the words that divide the sources.
- Expression goes from restrained to expressive.
- Interpretation replaces the sources' own words with those of images further out on the board, and lets the surface distort itself.
- Depth, Scale and Light change only the surface.

Every slider change and every variation is kept as a version with its sources, settings and text. Text that you type over stays as you wrote it when sliders move.

## Using a direction

A direction is also a small design system (`src/app/system.ts`): ground, surface, ink, accent, type, corners, density. The colours come from the palette and are moved until text can be read: at least 7:1 for text and 4.5:1 for buttons and small text. The tests check this on many pairs in all versions.

The pieces (`src/app/apply/pieces.ts`) are drawn from that system: poster, app, icon, website, cover, pack, card, wallpaper, interface kit, pattern and slide. The type facet decides the typeface, so you can type a different one over it. All typefaces are free Google Fonts, served from the app itself.

## Taste

Each action leaves a small signal on the images it touched (`src/app/taste.ts`). Affinity is measured against every image separately, so unrelated likes can exist together. A word appears only when at least three different images support it. Signals lose half their weight in 45 days. In the taste arrangement, drag a word or an image toward the middle or the edge to correct it. "Forget taste" in the menu clears the log.

## Optional: a writing model (Grok)

Set `LLM_API_KEY` on the server to turn this on. Without it, River works fully and sends nothing.

| Variable | Default |
| --- | --- |
| `LLM_API_KEY` | none, an xAI key |
| `LLM_API_URL` | `https://api.grok.com/v1` |
| `LLM_MODEL` | `grok-4.7` |
| `LLM_IMAGE_MODEL` | `grok-imagine-image-2.0`, or `off` |

With a key, Grok makes the options, writes the name and text of a direction, adds one line to the taste view, and a Picture button makes an image from the prompt. The images you select are sent to xAI (768 px for options, 384 px for the rest), including images you added. If a request fails, the text from the device stays and an option can be tried again.

A round of eight options is one text request and eight image requests. In December 2026 xAI lists $0.04 for each image with `grok-imagine-image-2.0` and $0.02 with `grok-imagine-image`. Reference images can cost extra.

The key stays on the server and the route accepts only requests from the app itself. It has no login and no rate limit, so anyone who can open your deployment can use it. Set a spending limit on the key.

## Tune the feel

Menu, then "Tune with DialKit". It changes the springs, the links and the tile shader live. In development, DialKit's Save writes the values to `src/app/Tune.tsx`.

All movement is spring-based and can be interrupted. A new target keeps the current position and speed.

## Run

```bash
npm install
npm run dev
```

```bash
npm test
```

Work is saved in the browser (IndexedDB) on this device only. Add `?debug` to the address to get `window.river` in the console of a production build.

## Similarity and models

Each image has two vectors: SigLIP2 base (meaning, also used for text search) and DINOv3 base (visual structure). Each vector is centered on the board's mean, and the two are combined with equal weight. Ranking subtracts a hub penalty (CSLS), so a few average-looking images cannot appear near the top of every result.

A search with a lexicon word needs no download. The first other search downloads the SigLIP2 text model (about 280 MB). The first image you add downloads the two vision models (about 120 MB). Added images can be used at once; their words arrive when the models have read them.

## Rebuild the data

Put the original images in `public/images`, then run:

```bash
npm run precompute
```

This makes the thumbnails, the vectors, the 3D layout, the clusters and their names (`src/data/space.json`), then the lexicon, the atlas and the subject masks. Without `public/images`, it rebuilds from the thumbnails that `src/data/space.json` lists. The first run downloads about 1 GB of models. Results are cached in `.cache/precompute`.

After a change to the word list only:

```bash
npm run lexicon
```
