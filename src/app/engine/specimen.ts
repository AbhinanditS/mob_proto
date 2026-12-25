// Draws directions. A direction on the table is live: every value that shapes
// it is a spring, so choosing another version, dragging a slider or adding a
// source always morphs from what is on screen now. Versions elsewhere (buds,
// filmstrip, tray) are stills drawn once.

import type { Library } from "../library";
import type { Lab } from "../colour";
import { mixPalette, normalizeWeights } from "../synth";
import { isVersion, VARIANTS, type Doc, type Version } from "../types";
import { program, type GL, type Program } from "./gl";
import { FULL_VS, SPECIMEN_FS } from "./shaders";
import { Spring } from "./spring";
import type { Textures } from "./textures";
import { tune } from "./tune";

const LIVE_SIZE = 512;
const STILL_SIZE = 256;
const STILL_LIMIT = 48;

interface Target {
  tex: WebGLTexture;
  fbo: WebGLFramebuffer;
  size: number;
}

interface Values {
  sources: { ref: string; weight: number }[];
  coh: number;
  con: number;
  exp: number;
  int: number;
  treat: number[];
  off: [number, number];
  ang: number;
  palette: Lab[];
}

interface Live {
  target: Target;
  weights: Map<string, Spring>;
  nums: Spring[]; // coh, con, exp, int, treat × 6, off × 2, ang
  palette: Lab[];
  version: Version;
  dirty: boolean;
}

interface Still {
  target: Target;
  dirty: boolean;
  used: number;
  version: Version;
  url?: string;
}

// A seed becomes a place in the noise and an angle: numbers that can be moved
// between smoothly.
function seedPlace(seed: number): [number, number, number] {
  const f = (k: number) => {
    const x = Math.sin(seed * 12.9898 + k * 78.233) * 43758.5453;
    return x - Math.floor(x);
  };
  // The first source stays on the left, as in the slider and on the table.
  return [f(1) * 14, f(2) * 14, (f(3) - 0.5) * 1.3];
}

export class Specimens {
  private live = new Map<string, Live>();
  private stills = new Map<string, Still>();
  private prog!: Program;
  private quad!: WebGLVertexArrayObject;
  private clock = 0;

  constructor(private gl: GL, private lib: Library, private textures: Textures, private doc: () => Doc) {}

  setup(quad: WebGLVertexArrayObject) {
    this.quad = quad;
    this.prog = program(this.gl, FULL_VS, SPECIMEN_FS);
    this.live.clear();
    this.stills.clear();
  }

  private target(size: number): Target {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, Math.log2(size) + 1, gl.RGBA8, size, size);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT);
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { tex, fbo, size };
  }

  private free(t: Target) {
    this.gl.deleteFramebuffer(t.fbo);
    this.gl.deleteTexture(t.tex);
  }

  private palette(v: Version): Lab[] {
    const { materials, weights } = this.lib.materials(this.doc(), v);
    const p = mixPalette(materials, weights, v.params, v.treat).map((s) => s.lab);
    while (p.length < 5) p.push(p[0] ?? [0.8, 0, 0]);
    return p;
  }

  private numbers(v: Version): number[] {
    const [x, y, a] = seedPlace(v.seed);
    const p = v.params;
    return [p.cohesion, p.contrast, p.expression, p.interpretation, ...VARIANTS.map((k) => v.treat[k] ?? 0), x, y, a];
  }

  private stats(ref: string): { mean: Lab; sd: Lab } {
    if (!isVersion(ref)) {
      const c = this.lib.coloursOf(ref);
      return c ?? { mean: [0.8, 0, 0], sd: [0.1, 0.03, 0.03] };
    }
    const m = this.lib.material(this.doc(), ref);
    const mean: Lab = [0, 0, 0];
    const sd: Lab = [0, 0, 0];
    for (const s of m?.swatches ?? []) for (let d = 0; d < 3; d++) mean[d] += s.lab[d] * s.share;
    for (const s of m?.swatches ?? []) for (let d = 0; d < 3; d++) sd[d] += (s.lab[d] - mean[d]) ** 2 * s.share;
    return { mean, sd: sd.map((x) => Math.sqrt(x) + 0.02) as Lab };
  }

  private draw(t: Target, x: Values) {
    const gl = this.gl;
    const u = this.prog.u;
    const list = x.sources.slice(0, 5);
    const w = normalizeWeights(list.map((s) => s.weight));
    const tex = list.map((s) => (isVersion(s.ref) ? this.still(s.ref)?.tex : this.textures.source(s.ref)) ?? this.textures.blank);
    const stats = list.map((s) => this.stats(s.ref));
    this.prog.use();
    for (let k = 0; k < 5; k++) {
      gl.activeTexture(gl.TEXTURE2 + k);
      gl.bindTexture(gl.TEXTURE_2D, tex[k] ?? this.textures.blank);
      gl.uniform1i(u(`u${k}`), 2 + k);
    }
    const pad = <T,>(a: T[], fill: T) => [...a, ...new Array(5 - a.length).fill(fill)] as T[];
    gl.uniform1i(u("uN"), list.length);
    gl.uniform1fv(u("uW[0]"), pad(w, 0));
    gl.uniform1fv(u("uAsp[0]"), pad(list.map((s) => (isVersion(s.ref) ? 1 : this.aspect(s.ref))), 1));
    gl.uniform3fv(u("uMean[0]"), pad(stats.map((s) => s.mean), [0, 0, 0] as Lab).flat());
    gl.uniform3fv(u("uSd[0]"), pad(stats.map((s) => s.sd), [1, 1, 1] as Lab).flat());
    gl.uniform1f(u("uCoh"), x.coh);
    gl.uniform1f(u("uCon"), x.con);
    gl.uniform1f(u("uExp"), x.exp);
    gl.uniform1f(u("uInt"), x.int);
    gl.uniform1fv(u("uTreat[0]"), x.treat);
    gl.uniform2f(u("uOff"), x.off[0], x.off[1]);
    gl.uniform1f(u("uAng"), x.ang);
    gl.uniform3fv(u("uPal[0]"), x.palette.slice(0, 5).flat());
    gl.uniform3f(u("uTune"), tune.material.warp, tune.material.edge, tune.material.grain);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
    gl.viewport(0, 0, t.size, t.size);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.quad);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
    gl.enable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    gl.generateMipmap(gl.TEXTURE_2D);
  }

  private aspect(id: string) {
    const it = this.lib.get(id);
    return it ? it.w / it.h || 1 : 1;
  }

  private values(v: Version): Values {
    const n = this.numbers(v);
    return {
      sources: v.sources, coh: n[0], con: n[1], exp: n[2], int: n[3], treat: n.slice(4, 10), off: [n[10], n[11]], ang: n[12], palette: this.palette(v),
    };
  }

  // Point a live tile at a version. Called every frame; cheap when unchanged.
  // `from` starts the tile as another version, for a bud that becomes a tile.
  aim(key: string, v: Version, from?: Version) {
    let l = this.live.get(key);
    if (!l) {
      const s = from ?? v;
      l = {
        target: this.target(LIVE_SIZE), weights: new Map(s.sources.map((x) => [x.ref, new Spring(x.weight)])),
        nums: this.numbers(s).map((x) => new Spring(x)), palette: this.palette(s), version: s, dirty: true,
      };
      this.live.set(key, l);
    }
    if (l.version !== v) {
      const turn = l.nums[12];
      this.numbers(v).forEach((x, i) => (l!.nums[i].to = x));
      // Turn the short way round.
      turn.to = turn.x + ((((turn.to - turn.x) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI;
      for (const s of l.weights.values()) s.to = 0;
      for (const s of v.sources) {
        if (!l.weights.has(s.ref)) l.weights.set(s.ref, new Spring(0));
        l.weights.get(s.ref)!.to = s.weight;
      }
      l.version = v;
      l.dirty = true;
    }
  }

  drop(key: string) {
    const l = this.live.get(key);
    if (l) this.free(l.target);
    this.live.delete(key);
  }

  tile(key: string): WebGLTexture | null {
    return this.live.get(key)?.target.tex ?? null;
  }

  step(dt: number): boolean {
    this.clock++;
    let busy = false;
    for (const l of this.live.values()) {
      let moving = l.dirty;
      // While a slider is held the tile follows closely; between versions it morphs.
      const feel = { stiffness: tune.motion.morph.stiffness * 0.7, damping: 1 };
      for (const s of l.nums) moving = s.step(dt, feel, 0.0005) || moving;
      for (const [ref, s] of l.weights) {
        moving = s.step(dt, feel, 0.0005) || moving;
        if (s.to === 0 && s.x < 0.001) l.weights.delete(ref);
      }
      if (!moving) continue;
      busy = true;
      const goal = this.palette(l.version);
      const k = 1 - Math.exp(-dt * 10);
      l.palette = l.palette.map((c, i) => c.map((x, d) => x + (goal[i][d] - x) * k) as Lab);
      const n = l.nums.map((s) => s.x);
      // Sources keep the order of the version, then any that are fading out.
      const order = [...l.version.sources.map((s) => s.ref), ...[...l.weights.keys()].filter((r) => !l.version.sources.some((s) => s.ref === r))];
      this.draw(l.target, {
        sources: order.filter((r) => l.weights.has(r)).map((ref) => ({ ref, weight: Math.max(0, l.weights.get(ref)!.x) })),
        coh: n[0], con: n[1], exp: n[2], int: n[3], treat: n.slice(4, 10), off: [n[10], n[11]], ang: n[12], palette: l.palette,
      });
      l.dirty = false;
    }
    if (this.stills.size > STILL_LIMIT) {
      const old = [...this.stills].filter(([, s]) => s.used < this.clock - 60).sort((a, b) => a[1].used - b[1].used);
      for (const [id, s] of old.slice(0, this.stills.size - STILL_LIMIT)) {
        this.free(s.target);
        this.stills.delete(id);
      }
    }
    return busy;
  }

  // The texture of one saved version.
  still(id: string): { tex: WebGLTexture } | null {
    let s = this.stills.get(id);
    if (!s) {
      const version = this.lib.version(this.doc(), id);
      if (!version) return null;
      s = { target: this.target(STILL_SIZE), dirty: true, used: 0, version };
      this.stills.set(id, s);
    }
    s.used = this.clock;
    if (s.dirty) {
      s.dirty = false;
      this.draw(s.target, this.values(s.version));
      s.url = undefined;
    }
    return s.target;
  }

  // A picture file of a version, for the filmstrip and the writing model.
  snapshot(v: Version, size = 128): string {
    const t = this.target(size === 128 ? 128 : 512);
    this.draw(t, this.values(v));
    const gl = this.gl;
    const px = new Uint8Array(t.size * t.size * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
    gl.readPixels(0, 0, t.size, t.size, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.free(t);
    const c = document.createElement("canvas");
    c.width = c.height = t.size;
    c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(px.buffer), t.size, t.size), 0, 0);
    return c.toDataURL("image/jpeg", 0.86);
  }

  // An image arrived or changed: everything made from it is drawn again.
  touch(id: string | null) {
    const doc = this.doc();
    for (const l of this.live.values()) if (!id || this.uses(doc, l.version, id)) l.dirty = true;
    for (const s of this.stills.values()) if (!id || this.uses(doc, s.version, id)) s.dirty = true;
  }

  private uses(doc: Doc, v: Version, id: string): boolean {
    return v.sources.some((s) => s.ref === id || (isVersion(s.ref) && this.lib.images(doc, s.ref).includes(id)));
  }
}
