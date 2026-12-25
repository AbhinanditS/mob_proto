// Draws directions. A direction on the table is live: every value that shapes
// it is a spring, so choosing another version, dragging a slider or adding a
// source always morphs from what is on screen now. Versions elsewhere (buds,
// filmstrip, tray) are stills drawn once.

import type { Lab, Swatch } from "../colour";
import type { Library } from "../library";
import { LOOK_SIZE } from "../look";
import { bodyOf, glossOf } from "../suggest";
import { mixPalette, normalizeWeights } from "../synth";
import { colourRoles } from "../system";
import { isVersion, MIXES, ROLES, VARIANTS, type Doc, type ParamKey, type Version } from "../types";
import { begin, built, program, type GL, type Program } from "./gl";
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

// Everything the shader needs that is a plain number, in one list, so a live
// tile can hold one spring for each.
const PARAMS: ParamKey[] = ["cohesion", "contrast", "expression", "interpretation", "depth", "scale", "light"];
const TREAT = PARAMS.length;
const MIX = TREAT + VARIANTS.length;
const PLACE = MIX + MIXES.length; // noise x, noise y, angle

type Tint = Lab[]; // ground, ink, accent, second, then the palette from dark to light

interface Values {
  sources: { ref: string; weight: number; roles: number[] }[]; // roles in the order of ROLES
  n: number[];
  gloss: number;
  body: number; // how much of a real material the matter is
  tint: Tint;
}

export type Part = "tile" | "matter" | "subject";

interface Live {
  target: Target;
  sources: Map<string, Spring[]>; // weight, then one per role
  nums: Spring[];
  gloss: Spring;
  body: Spring;
  tint: Tint;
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
  return [f(1) * 14, f(2) * 14, (f(3) - 0.5) * 1.1];
}

export class Specimens {
  private live = new Map<string, Live>();
  private stills = new Map<string, Still>();
  private made: Program | null = null;
  private building: ReturnType<typeof begin> | null = null;
  private quad!: WebGLVertexArrayObject;
  private clock = 0;

  constructor(private gl: GL, private lib: Library, private textures: Textures, private doc: () => Doc) {}

  setup(quad: WebGLVertexArrayObject) {
    this.quad = quad;
    this.made = null;
    // The shader is large. It is compiled in the background from the start, and
    // used once before anyone needs it, so the first combine does not wait.
    this.building = begin(this.gl, FULL_VS, SPECIMEN_FS);
    this.live.clear();
    this.stills.clear();
  }

  private get prog(): Program {
    return (this.made ??= program(this.gl, FULL_VS, SPECIMEN_FS, this.building ?? undefined));
  }

  // Called while nothing else is going on. True when all is ready.
  warm(): boolean {
    if (this.made) return true;
    if (this.building && !built(this.gl, this.building)) return false;
    const t = this.target(8);
    this.draw(t, {
      sources: [0, 1].map((k) => ({ ref: this.lib.items[k].id, weight: 0.5, roles: k ? [0, 1, 1, 0] : [1, 0, 0, 1] })),
      n: [...PARAMS.map(() => 0.5), ...VARIANTS.map(() => 0.1), ...MIXES.map(() => 0.1), 1, 1, 0], gloss: 0.5, body: 0.5,
      tint: Array.from({ length: 9 }, () => [0.5, 0, 0] as Lab),
    });
    this.free(t);
    return true;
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

  private tint(v: Version): Tint {
    const doc = this.doc();
    const { materials, weights } = this.lib.materials(doc, v);
    const palette: Swatch[] = mixPalette(materials, weights, v.params, v.treat, this.lib.roles(doc, v).colour);
    const c = colourRoles(palette, v.params, v.treat);
    const ramp = palette.map((s) => s.lab).sort((p, q) => p[0] - q[0]);
    while (ramp.length < 5) ramp.push(ramp[ramp.length - 1] ?? [0.8, 0, 0]);
    // The ramp reaches from near dark to near light, or a tint would be grey fog.
    const lo = Math.min(ramp[0][0], 0.24);
    const hi = Math.max(ramp[4][0], 0.93);
    ramp[0] = [lo, ramp[0][1], ramp[0][2]];
    ramp[4] = [hi, ramp[4][1], ramp[4][2]];
    return [c.ground, c.ink, c.accent, c.second, ...ramp.slice(0, 5)];
  }

  private numbers(v: Version): number[] {
    return [...PARAMS.map((k) => v.params[k]), ...VARIANTS.map((k) => v.treat[k] ?? 0), ...MIXES.map((k) => v.mix[k] ?? 0), ...seedPlace(v.seed)];
  }

  private given(v: Version): { ref: string; weight: number; roles: number[] }[] {
    const roles = this.lib.roles(this.doc(), v);
    return v.sources.map((s) => ({ ref: s.ref, weight: s.weight, roles: ROLES.map((r) => (roles[r] === s.ref ? 1 : 0)) }));
  }

  private surface(v: Version): { gloss: number; body: number } {
    const doc = this.doc();
    const ref = this.lib.roles(doc, v).matter;
    const m = this.lib.material(doc, ref);
    if (!m) return { gloss: 0.3, body: 0.5 };
    // A direction used as material is always a surface.
    return { gloss: glossOf(m.z), body: isVersion(ref) ? 1 : bodyOf(this.lib.lookOf(ref), m.z) };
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

  // A direction that feeds another one is looked at like an image: drawn small
  // once, with its subject in the alpha.
  private look(ref: string) {
    if (isVersion(ref) && !this.lib.hasLook(ref)) {
      const v = this.lib.version(this.doc(), ref);
      if (v) this.lib.setLook(ref, this.pixels(v, LOOK_SIZE), 1);
    }
    return this.lib.lookOf(ref);
  }

  private draw(t: Target, x: Values, part: Part = "tile") {
    const gl = this.gl;
    const u = this.prog.u;
    const list = x.sources.slice(0, 5);
    const w = normalizeWeights(list.map((s) => s.weight));
    const tex = list.map((s) => (isVersion(s.ref) ? this.still(s.ref)?.tex : this.textures.source(s.ref)) ?? this.textures.blank);
    const stats = list.map((s) => this.stats(s.ref));
    const looks = list.map((s) => this.look(s.ref));
    // Roles always add up to one, also while a role moves from one to another.
    const sum = ROLES.map((_, r) => list.reduce((a, s) => a + s.roles[r], 0) || 1);
    this.prog.use();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.textures.mini);
    gl.uniform1i(u("uMini"), 0);
    for (let k = 0; k < 5; k++) {
      gl.activeTexture(gl.TEXTURE2 + k);
      gl.bindTexture(gl.TEXTURE_2D, tex[k] ?? this.textures.blank);
      gl.uniform1i(u(`u${k}`), 2 + k);
    }
    const pad = <T,>(a: T[], fill: T) => [...a, ...new Array(5 - a.length).fill(fill)] as T[];
    const n = x.n;
    gl.uniform1i(u("uN"), list.length);
    gl.uniform1f(u("uSize"), t.size);
    gl.uniform1i(u("uMode"), part === "matter" ? 1 : part === "subject" ? 2 : 0);
    gl.uniform1fv(u("uW[0]"), pad(w, 0));
    ["uForm[0]", "uMatter[0]", "uHue[0]", "uGlow[0]"].forEach((name, r) => gl.uniform1fv(u(name), pad(list.map((s) => s.roles[r] / sum[r]), 0)));
    gl.uniform1fv(u("uLayer[0]"), pad(list.map((s) => (isVersion(s.ref) ? -1 : this.textures.layer(s.ref))), -1));
    gl.uniform4fv(u("uFrame[0]"), pad(looks.map((l) => l.frame as number[]), [0.5, 0.5, 0.5, 0.5]).flat());
    gl.uniform4fv(u("uPatch[0]"), pad(looks.map((l) => l.patch as number[]), [0.5, 0.5, 0.3, 0.3]).flat());
    gl.uniform2fv(u("uTone[0]"), pad(looks.map((l) => [l.groundL, l.figureL]), [0.8, 0.4]).flat());
    const main = list.reduce((a, s, k) => (s.roles[1] > list[a].roles[1] ? k : a), 0);
    gl.uniform2fv(u("uLut[0]"), looks[main]?.lut ?? new Array(32).fill(0.5));
    gl.uniform3fv(u("uMean[0]"), pad(stats.map((s) => s.mean), [0, 0, 0] as Lab).flat());
    gl.uniform3fv(u("uSd[0]"), pad(stats.map((s) => s.sd), [1, 1, 1] as Lab).flat());
    ["uCoh", "uCon", "uExp", "uInt", "uDepth", "uScale", "uLight"].forEach((name, i) => gl.uniform1f(u(name), n[i]));
    gl.uniform1fv(u("uTreat[0]"), n.slice(TREAT, MIX));
    gl.uniform1fv(u("uMix[0]"), n.slice(MIX, PLACE));
    gl.uniform2f(u("uOff"), n[PLACE], n[PLACE + 1]);
    gl.uniform1f(u("uAng"), n[PLACE + 2]);
    gl.uniform1f(u("uGloss"), x.gloss);
    gl.uniform1f(u("uBody"), x.body);
    ["uGround", "uInk", "uAccent", "uSecond"].forEach((name, i) => gl.uniform3f(u(name), ...x.tint[i]));
    gl.uniform3fv(u("uRamp[0]"), x.tint.slice(4).flat());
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

  private values(v: Version): Values {
    return { sources: this.given(v), n: this.numbers(v), ...this.surface(v), tint: this.tint(v) };
  }

  // Point a live tile at a version. Called every frame; cheap when unchanged.
  // `from` starts the tile as another version, for a bud that becomes a tile.
  aim(key: string, v: Version, from?: Version) {
    let l = this.live.get(key);
    if (!l) {
      const s = from ?? v;
      l = {
        target: this.target(LIVE_SIZE), sources: new Map(this.given(s).map((x) => [x.ref, [x.weight, ...x.roles].map((q) => new Spring(q))])),
        nums: this.numbers(s).map((x) => new Spring(x)), gloss: new Spring(this.surface(s).gloss), body: new Spring(this.surface(s).body), tint: this.tint(s), version: s, dirty: true,
      };
      this.live.set(key, l);
    }
    if (l.version !== v) {
      const turn = l.nums[PLACE + 2];
      this.numbers(v).forEach((x, i) => (l!.nums[i].to = x));
      // Turn the short way round.
      turn.to = turn.x + ((((turn.to - turn.x) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI;
      l.gloss.to = this.surface(v).gloss;
      l.body.to = this.surface(v).body;
      for (const q of l.sources.values()) for (const s of q) s.to = 0;
      for (const s of this.given(v)) {
        if (!l.sources.has(s.ref)) l.sources.set(s.ref, [0, 0, 0, 0, 0].map(() => new Spring(0)));
        const q = l.sources.get(s.ref)!;
        [s.weight, ...s.roles].forEach((x, i) => (q[i].to = x));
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
      for (const s of [...l.nums, l.gloss, l.body]) moving = s.step(dt, feel, 0.0005) || moving;
      for (const [ref, q] of l.sources) {
        for (const s of q) moving = s.step(dt, feel, 0.0005) || moving;
        if (q.every((s) => s.to === 0 && s.x < 0.002)) l.sources.delete(ref);
      }
      if (!moving) continue;
      busy = true;
      const goal = this.tint(l.version);
      const k = l.dirty && l.tint.length !== goal.length ? 1 : 1 - Math.exp(-dt * 10);
      l.tint = goal.map((c, i) => c.map((x, d) => (l.tint[i]?.[d] ?? x) + (x - (l.tint[i]?.[d] ?? x)) * k) as Lab);
      // Sources keep the order of the version, then any that are fading out.
      const order = [...l.version.sources.map((s) => s.ref), ...[...l.sources.keys()].filter((r) => !l.version.sources.some((s) => s.ref === r))];
      this.draw(l.target, {
        sources: order.filter((r) => l.sources.has(r)).map((ref) => {
          const [w, ...roles] = l.sources.get(ref)!.map((s) => Math.max(0, s.x));
          return { ref, weight: w, roles };
        }),
        n: l.nums.map((s) => s.x), gloss: l.gloss.x, body: l.body.x, tint: l.tint,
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

  // The pixels of a version, or of one part of it: the material alone, or the
  // subject cut out with a clear ground (premultiplied).
  pixels(v: Version, size: number, part: Part = "tile"): Uint8ClampedArray {
    const t = this.target(size);
    this.draw(t, this.values(v), part);
    const gl = this.gl;
    const px = new Uint8Array(size * size * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
    gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.free(t);
    return new Uint8ClampedArray(px.buffer);
  }

  canvas(v: Version, size: number, part: Part = "tile"): HTMLCanvasElement {
    const px = this.pixels(v, size, part);
    for (let i = 3; i < px.length; i += 4) {
      const a = part === "subject" ? px[i] : 255;
      if (part === "subject" && a > 0 && a < 255) for (let c = 1; c <= 3; c++) px[i - c] = Math.min(255, (px[i - c] * 255) / a);
      px[i] = a;
    }
    const c = document.createElement("canvas");
    c.width = c.height = size;
    c.getContext("2d")!.putImageData(new ImageData(px as Uint8ClampedArray<ArrayBuffer>, size, size), 0, 0);
    return c;
  }

  // A picture file of a version, for the filmstrip and the writing model.
  snapshot(v: Version, size = 128): string {
    return this.canvas(v, size).toDataURL("image/jpeg", 0.86);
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
