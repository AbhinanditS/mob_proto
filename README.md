# River

River is a table for images on your phone. You put images together, change how they mix, and find out what you like by doing it.

## What you can do

| Gesture | Result |
| --- | --- |
| Tap an image in the tray | It goes to the table. A second tap takes it off. |
| Hold an image in the tray, then drag | It lifts out and the tray closes under your finger. |
| Drag | Move. Hold near the edge to move the table. |
| Tap one or more images | Select. The dock changes to fit the selection. |
| Hold on empty space, then draw | Select with a lasso. |
| Two fingers on an image | Size and turn it. |
| Two fingers on the table | Zoom. |
| Double tap | Open large. A video plays. |
| Put two images side by side | A liquid link forms. Pull them apart to break it. Drag or tap the link to use the group. |
| Press one image onto another and hold | They combine into a direction. |
| Press an image onto a direction and hold | It becomes one more source (up to five). |
| Drag a source nearer to its direction | It gets more influence. Drag it far away to take it out. |
| Slide along the filmstrip | The tile morphs through every version. Let go to stay. |
| **Vary** | Six versions appear around the tile. Tap to choose, drag one onto another to combine them, drag one away to make it a new direction. |
| Pull the dock up | The tray opens, or the text of the selected direction. |

The tray has six arrangements: a spiral you can pull along, a wall, a 3D cloud with cluster names, a colour map, your taste, and saved things. Search works with words. You can add your own images and videos.

On a computer, use the wheel to move, Ctrl and wheel to zoom, Enter to combine, Delete to remove, and Ctrl or Cmd Z to undo.

## Three kinds of relationship

River keeps these apart, and draws them differently:

- What the model finds alike: thin lines from the selected image, and the distance between two images in the dock.
- What you put together: the liquid link.
- What you asked for: a direction.

A large distance is information, not a reason to refuse. Any images can be combined.

## How a direction is made

Everything here runs on the device, and nothing is hard-coded per image.

The words come from a lexicon of 179 style words in eight facets (`scripts/lexicon.ts`). Each word is embedded with the SigLIP2 text model, and each image is scored against each word. The sliders are operations on those scores (`src/app/synth.ts`):

- Blend is the weight of each source.
- Cohesion chooses the kind of mean, from "the loudest source wins" to "all sources must agree".
- Contrast rewards or removes the words that divide the sources.
- Expression moves words along the line from restrained to expressive in the text model's space.
- Interpretation replaces the sources' own words with those of images further out on the board.

The tile is a study made by a shader from the pixels of the sources (`src/app/engine/shaders.ts`). It is not a generated picture. The same sliders drive it.

Every slider change and every variation is kept as a version with its sources, settings and text. Text that you type over stays as you wrote it when sliders move.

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

With a key, Grok writes the name and text of a direction, adds one line to the taste view, and a Picture button makes an image from the prompt. The source images are sent to xAI at 384 px, including images you added. If a request fails, the text from the device stays.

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

This makes the thumbnails, the vectors, the 3D layout, the clusters and their names (`src/data/space.json`), then the lexicon and the atlas. Without `public/images`, it rebuilds from the thumbnails that `src/data/space.json` lists. The first run downloads about 1 GB of models. Results are cached in `.cache/precompute`.

After a change to the word list only:

```bash
npm run lexicon
```
