// Taking a direction away: pictures through the share sheet of the phone (or a
// download), and tokens or text through the clipboard.

import { ready } from "./apply/fonts";
import { PIECES, render } from "./apply/pieces";
import type { Stage } from "./engine/stage";
import { store } from "./store";
import { promptOf, sheetOf } from "./synth";
import { fileName, tokensCss, tokensJson, tokensTailwind } from "./system";
import { kitFor, systemFor } from "./ui/Uses";

const PRINT = 2048;

const toFile = (c: HTMLCanvasElement, name: string) =>
  new Promise<File>((ok, no) => c.toBlob((b) => (b ? ok(new File([b], name, { type: "image/png" })) : no(new Error("The picture is too large for this browser"))), "image/png"));

export async function give(files: File[]) {
  if (navigator.canShare?.({ files }) && matchMedia("(pointer: coarse)").matches) {
    try {
      await navigator.share({ files });
      return;
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return; // closed by the person
    }
  }
  for (const f of files) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(f);
    a.download = f.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 20_000);
  }
}

function named(dir: string) {
  const v = store.current(dir)!;
  const reading = store.lib.reading(store.doc, v);
  return { v, reading, name: store.direction(dir)?.title ?? sheetOf(reading, v).name };
}

export async function pieceFiles(stage: Stage, dir: string, keys: string[]): Promise<File[]> {
  const { v, name } = named(dir);
  const s = systemFor(v);
  await ready([s.type.display, s.type.text], s.type.weight);
  const kit = kitFor(stage, dir, v, PRINT, true);
  const out: File[] = [];
  for (const p of PIECES.filter((q) => keys.includes(q.key))) {
    const c = document.createElement("canvas");
    render(p, kit, c, p.scale);
    out.push(await toFile(c, `${fileName(name)}-${p.key}.png`));
  }
  return out;
}

export async function artFile(stage: Stage, dir: string, part: "tile" | "subject" | "matter"): Promise<File> {
  const { v, name } = named(dir);
  const suffix = { tile: "artwork", subject: "cutout", matter: "material" }[part];
  return toFile(stage.specimens.canvas(v, PRINT, part), `${fileName(name)}-${suffix}.png`);
}

export function textOf(dir: string, kind: "css" | "tailwind" | "json" | "prompt"): string {
  const { v, reading, name } = named(dir);
  const s = systemFor(v);
  if (kind === "prompt") return promptOf(reading, v);
  if (kind === "json") return tokensJson(name, s, promptOf(reading, v));
  return kind === "css" ? tokensCss(name, s) : tokensTailwind(name, s);
}
