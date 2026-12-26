// Images on the GPU. Every image has a 128 px cell in one array texture, so all
// of them can be drawn at once. The alpha of a cell is the mask of its subject. Images that are large on screen also get their
// own texture, loaded on demand and dropped when others need the room.

import { refineMask } from "@/lib/subject";
import { ATLAS, type Library } from "../library";
import type { GL } from "./gl";

const HI_SIZE = 640;
const HI_LIMIT = 44;
const LOADS = 6;

interface Hi {
  tex: WebGLTexture;
  mix: number; // fades in once loaded
  used: number;
  state: "waiting" | "loading" | "ready" | "failed";
}

export class Textures {
  mini!: WebGLTexture;
  blank!: WebGLTexture;
  ready = false;
  private layers = new Map<string, number>();
  private nextLayer = 0;
  private maxLayers = 256;
  private hi = new Map<string, Hi>();
  private loading = 0;
  private clock = 0;
  private atlas: ImageBitmap | null = null;
  private cells: Uint8Array | null = null; // the whole atlas as RGBA, mask in alpha
  private videos = new Map<string, HTMLVideoElement>();
  private added = new Map<string, Uint8Array>(); // cells of images that were added

  constructor(private gl: GL, private lib: Library, private changed: (id: string | null) => void) {
    this.setup();
  }

  private setup() {
    const gl = this.gl;
    this.maxLayers = Math.min(gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS), 512);
    this.mini = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.mini);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 6, gl.RGBA8, ATLAS.cell, ATLAS.cell, this.maxLayers);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.blank = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.blank);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([235, 235, 235, 255]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  }

  // The context came back after iOS took it away: upload everything again.
  restore() {
    this.hi.clear();
    this.loading = 0;
    this.setup();
    if (this.atlas) this.fillAtlas(this.atlas);
    for (const id of this.layers.keys()) if (this.lib.indexOf(id) >= this.lib.boardSize) this.addCell(id);
  }

  async load() {
    const [res, sub] = await Promise.all([fetch(ATLAS.url), fetch(ATLAS.subjects)]);
    if (!res.ok || !sub.ok) throw new Error(`Atlas: ${res.status} ${sub.status}`);
    const [bitmap, masks] = await Promise.all([res.blob().then((b) => createImageBitmap(b)), sub.blob().then((b) => createImageBitmap(b))]);
    this.atlas = bitmap;
    const colour = new PixelCanvas(bitmap.width, bitmap.height);
    colour.ctx.drawImage(bitmap, 0, 0);
    const px = new Uint8Array(colour.ctx.getImageData(0, 0, bitmap.width, bitmap.height).data.buffer);
    colour.ctx.drawImage(masks, 0, 0, bitmap.width, bitmap.height);
    const mk = colour.ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
    for (let i = 3; i < px.length; i += 4) px[i] = mk[i - 3];
    masks.close();
    this.cells = px;
    this.lib.items.slice(0, this.lib.boardSize).forEach((it, i) => this.layers.set(it.id, i));
    this.nextLayer = this.lib.boardSize;
    this.fillAtlas(bitmap);
    this.readAtlasColours(bitmap);
    this.ready = true;
    this.adopt();
    this.changed(null);
  }

  private fillAtlas(bitmap: ImageBitmap) {
    const gl = this.gl;
    const c = ATLAS.cell;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.mini);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, bitmap.width);
    gl.pixelStorei(gl.UNPACK_IMAGE_HEIGHT, bitmap.height);
    const bytes = this.cells!;
    for (let i = 0; i < this.lib.boardSize; i++) {
      gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, (i % ATLAS.cols) * c);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, Math.floor(i / ATLAS.cols) * c);
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, c, c, 1, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
    }
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
    gl.pixelStorei(gl.UNPACK_IMAGE_HEIGHT, 0);
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
  }

  private readAtlasColours(bitmap: ImageBitmap) {
    const s = 24;
    const rows = Math.ceil(this.lib.boardSize / ATLAS.cols);
    const canvas = new PixelCanvas(ATLAS.cols * s, rows * s);
    canvas.ctx.imageSmoothingQuality = "medium";
    canvas.ctx.drawImage(bitmap, 0, 0, canvas.w, canvas.h);
    for (let i = 0; i < this.lib.boardSize; i++) {
      const it = this.lib.items[i];
      this.lib.setColours(it.id, canvas.ctx.getImageData((i % ATLAS.cols) * s, Math.floor(i / ATLAS.cols) * s, s, s).data);
      this.lib.setLook(it.id, this.cellOf(i), it.w / it.h);
    }
    this.lib.coloursReady();
  }

  private cellOf(i: number): Uint8Array {
    const c = ATLAS.cell;
    const wide = ATLAS.cols * c * 4;
    const out = new Uint8Array(c * c * 4);
    const x = (i % ATLAS.cols) * c * 4;
    const y = Math.floor(i / ATLAS.cols) * c;
    for (let r = 0; r < c; r++) out.set(this.cells!.subarray((y + r) * wide + x, (y + r) * wide + x + c * 4), r * c * 4);
    return out;
  }

  // The 128 px cell of an image, its subject mask in alpha.
  pixels(id: string): Uint8Array | null {
    const i = this.lib.indexOf(id);
    return i < 0 || !this.cells ? null : i < this.lib.boardSize ? this.cellOf(i) : (this.added.get(id) ?? null);
  }

  // All images of the board as small squares, for a picture made of pictures.
  crowd() {
    const { atlas, lib } = this;
    if (!atlas) return null;
    const c = ATLAS.cell;
    return {
      tones: lib.items.slice(0, lib.boardSize).map((it) => lib.coloursOf(it.id)?.mean ?? ([0.5, 0, 0] as [number, number, number])),
      draw: (ctx: CanvasRenderingContext2D, i: number, x: number, y: number, w: number, h: number) => {
        // The cells are squeezed to squares; take the part that is square in the image.
        const a = lib.items[i].w / lib.items[i].h;
        const u = Math.min(1, 1 / a) * c;
        const v = Math.min(1, a) * c;
        ctx.drawImage(atlas, (i % ATLAS.cols) * c + (c - u) / 2, Math.floor(i / ATLAS.cols) * c + (c - v) / 2, u, v, x, y, w, h);
      },
    };
  }

  // Images that were added are read into the atlas right away, so they have
  // colours and a mask before anything needs them.
  adopt() {
    if (!this.ready) return;
    for (const it of this.lib.items.slice(this.lib.boardSize)) this.layer(it.id);
  }
  // The vision model found the subject: make the cell again with its mask.
  again(id: string) {
    if (this.layers.has(id)) this.addCell(id);
  }

  // An upload or a render joins the atlas when it is first drawn.
  private async addCell(id: string) {
    const it = this.lib.get(id);
    if (!it) return;
    try {
      const blob = await (await fetch(it.thumb)).blob();
      const bitmap = await createImageBitmap(blob);
      const canvas = new PixelCanvas(ATLAS.cell, ATLAS.cell);
      canvas.ctx.fillStyle = "#fff";
      canvas.ctx.fillRect(0, 0, ATLAS.cell, ATLAS.cell);
      canvas.ctx.drawImage(bitmap, 0, 0, ATLAS.cell, ATLAS.cell);
      bitmap.close();
      const px = canvas.ctx.getImageData(0, 0, ATLAS.cell, ATLAS.cell).data;
      const mask = refineMask(px, ATLAS.cell, this.lib.subjects.get(id) ?? null);
      for (let i = 0; i < mask.length; i++) px[i * 4 + 3] = mask[i];
      this.lib.setLook(id, px, it.w / it.h);
      this.putCell(id, new Uint8Array(px.buffer));
      this.added.set(id, new Uint8Array(px.buffer));
      const small = new PixelCanvas(24, 24);
      small.ctx.drawImage(canvas.el, 0, 0, 24, 24);
      this.lib.setColours(id, small.ctx.getImageData(0, 0, 24, 24).data);
      this.lib.coloursReady();
      this.changed(id);
    } catch (err) {
      console.warn("Image not readable:", err);
    }
  }

  putCell(id: string, rgba: Uint8Array) {
    const gl = this.gl;
    let layer = this.layers.get(id);
    if (layer === undefined || layer < 0) {
      if (this.nextLayer >= this.maxLayers) this.nextLayer = this.lib.boardSize; // reuse the oldest extra cell
      layer = this.nextLayer++;
      for (const [k, l] of this.layers) if (l === layer) this.layers.delete(k);
      this.layers.set(id, layer);
    }
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.mini);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, ATLAS.cell, ATLAS.cell, 1, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
  }

  // Layer of an image, or -1 while it has none.
  layer(id: string): number {
    const l = this.layers.get(id);
    if (l === undefined && this.ready && this.lib.indexOf(id) >= 0) {
      this.layers.set(id, -1);
      this.addCell(id);
    }
    return l ?? -1;
  }

  private entry(id: string): Hi {
    let h = this.hi.get(id);
    if (!h) {
      h = { tex: this.gl.createTexture()!, mix: 0, used: 0, state: "waiting" };
      this.hi.set(id, h);
      this.coarse(id, h.tex);
    }
    h.used = this.clock;
    if (h.state === "waiting" && this.loading < LOADS) this.fetchLarge(id, h);
    return h;
  }

  // Ask for the large texture of an image. Returns it once it can be drawn.
  large(id: string): { tex: WebGLTexture; mix: number } | null {
    const h = this.entry(id);
    return h.state === "ready" ? h : null;
  }

  // For the specimen shader: always a texture, coarse until the image loads.
  source(id: string): WebGLTexture {
    return this.entry(id).tex;
  }

  private coarse(id: string, tex: WebGLTexture) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    const i = this.lib.indexOf(id);
    if (this.atlas && i >= 0 && i < this.lib.boardSize) {
      const c = ATLAS.cell;
      const cell = new PixelCanvas(c, c);
      cell.ctx.drawImage(this.atlas, (i % ATLAS.cols) * c, Math.floor(i / ATLAS.cols) * c, c, c, 0, 0, c, c);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cell.el);
    } else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([225, 225, 225, 255]));
    this.params();
    gl.generateMipmap(gl.TEXTURE_2D);
  }

  private async fetchLarge(id: string, h: Hi) {
    const it = this.lib.get(id);
    if (!it) return void (h.state = "failed");
    h.state = "loading";
    this.loading++;
    try {
      const blob = await (await fetch(it.thumb)).blob();
      const s = Math.min(1, HI_SIZE / Math.max(it.w, it.h));
      const bitmap = await createImageBitmap(blob, {
        resizeWidth: Math.max(1, Math.round(it.w * s)), resizeHeight: Math.max(1, Math.round(it.h * s)), resizeQuality: "medium",
      });
      if (this.hi.get(id) !== h) return; // evicted while loading
      const gl = this.gl;
      gl.bindTexture(gl.TEXTURE_2D, h.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
      bitmap.close();
      this.params();
      gl.generateMipmap(gl.TEXTURE_2D);
      h.state = "ready";
      this.changed(id);
    } catch (err) {
      h.state = "failed";
      console.warn("Image not loaded:", it.thumb, err);
    } finally {
      this.loading--;
    }
  }

  private params() {
    const gl = this.gl;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT);
  }

  // A video plays while it is held large; its frames go to the same texture.
  play(id: string | null) {
    for (const [k, v] of this.videos) if (k !== id) v.pause();
    const it = id ? this.lib.get(id) : undefined;
    if (!id || !it?.file) return;
    let v = this.videos.get(id);
    if (!v) {
      v = document.createElement("video");
      Object.assign(v, { src: it.file, muted: true, loop: true, playsInline: true });
      this.videos.set(id, v);
    }
    v.play().catch(() => {});
  }

  private stepVideo(): boolean {
    let live = false;
    for (const [id, v] of this.videos) {
      const h = this.hi.get(id);
      if (v.paused || v.readyState < 2) continue;
      live = true;
      if (h?.state !== "ready") continue;
      const gl = this.gl;
      gl.bindTexture(gl.TEXTURE_2D, h.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, v);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    return live;
  }

  // Once per frame: fade in new textures, free old ones. True while fading.
  step(dt: number): boolean {
    this.clock++;
    let busy = this.stepVideo();
    for (const h of this.hi.values()) {
      if (h.state === "ready" && h.mix < 1) {
        h.mix = Math.min(1, h.mix + dt / 0.18);
        busy = true;
      }
    }
    if (this.hi.size > HI_LIMIT) {
      const old = [...this.hi].filter(([, h]) => h.used < this.clock - 30 && h.state !== "loading").sort((a, b) => a[1].used - b[1].used);
      for (const [id, h] of old.slice(0, this.hi.size - HI_LIMIT)) {
        this.gl.deleteTexture(h.tex);
        this.hi.delete(id);
      }
    }
    return busy;
  }
}

// A 2D canvas for pixel reads. OffscreenCanvas has no 2D context on older iOS.
class PixelCanvas {
  el: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  constructor(public w: number, public h: number) {
    this.el = document.createElement("canvas");
    this.el.width = w;
    this.el.height = h;
    this.ctx = this.el.getContext("2d", { willReadFrequently: true })!;
  }
}
