// Draws images in any convex outline: mosaic stones, squares, round crops.
// Outlines are fans of triangles with a soft edge of one pixel. An image can
// carry a light map, which shows only the lit parts in full colour.

import { program, type GL, type Program } from "../engine/gl";
import type { Textures } from "../engine/textures";
import { DETAIL_GRID } from "@/lib/details";

const VS = `#version 300 es
precision highp float;
layout(location=0) in vec4 aPos;   // x, y in px, u, v
layout(location=1) in vec4 aTex;   // atlas layer or -1, hi-res mix, light row or -1, alpha
layout(location=2) in vec4 aColor; // plain colour, or tint and its share
uniform vec2 uRes;
out vec2 vUv;
flat out vec3 vTex;
out float vA;
out vec4 vC;
void main() {
  vUv = aPos.zw; vTex = aTex.xyz; vA = aTex.w; vC = aColor;
  gl_Position = vec4(aPos.xy / uRes * vec2(2., -2.) + vec2(-1., 1.), 0., 1.);
}`;

const LIGHTS = 16; // light maps in one row of the texture
const FS = `#version 300 es
precision highp float;
precision highp sampler2DArray;
in vec2 vUv;
flat in vec3 vTex;
in float vA;
in vec4 vC;
uniform sampler2DArray uMini;
uniform sampler2D uHi;
uniform sampler2D uLight;
uniform vec3 uBg;
uniform float uDark; // how far unlit parts go away
out vec4 o;
void main() {
  vec3 c = vC.rgb;
  if (vTex.x >= 0.) {
    c = texture(uMini, vec3(vUv, vTex.x)).rgb;
    if (vTex.y > 0.) c = mix(c, texture(uHi, vUv).rgb, vTex.y);
    c = mix(c, vC.rgb, vC.a);
    if (vTex.z >= 0. && uDark > 0.) {
      vec2 cell = vec2(mod(vTex.z, ${LIGHTS}.), floor(vTex.z / ${LIGHTS}.));
      vec2 size = vec2(textureSize(uLight, 0)) / ${DETAIL_GRID}.;
      vec2 p = clamp(vUv, .5 / ${DETAIL_GRID}., 1. - .5 / ${DETAIL_GRID}.);
      float l = texture(uLight, (cell + p) / size).r;
      float grey = dot(c, vec3(.3, .59, .11));
      vec3 off = mix(mix(vec3(grey), c, .12), uBg, .74);
      c = mix(c, off, uDark * (1. - smoothstep(.30, .72, l)));
    }
  }
  o = vec4(c, 1.) * vA;
}`;

const F = 12;
export type RGB = [number, number, number];
// Which part of the image fills which box on screen.
export interface Fit {
  x: number; // middle of the box, px
  y: number;
  sx: number; // image coordinates per px
  sy: number;
  u: number; // image coordinates at the middle
  v: number;
}

export class Painter {
  private prog!: Program;
  private vao!: WebGLVertexArrayObject;
  private buffer!: WebGLBuffer;
  private light!: WebGLTexture;
  private lightRows = 0;
  private data = new Float32Array(F * 3 * 4096);
  private n = 0;
  private hi: WebGLTexture | null = null;
  private dpr = 1;

  constructor(private gl: GL, private tex: Textures) {
    this.setup();
  }

  setup() {
    const gl = this.gl;
    this.prog = program(gl, VS, FS);
    this.vao = gl.createVertexArray()!;
    this.buffer = gl.createBuffer()!;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);
    for (let i = 0; i < 3; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, F * 4, i * 16);
    }
    gl.bindVertexArray(null);
    this.light = gl.createTexture()!;
    this.lightRows = 0;
  }

  // One byte per part and image, images one after the other.
  setLight(values: Uint8Array, images: number) {
    const gl = this.gl;
    const G = DETAIL_GRID;
    const rows = Math.max(1, Math.ceil(images / LIGHTS));
    const px = new Uint8Array(LIGHTS * G * rows * G);
    for (let i = 0; i < images; i++) {
      const ox = (i % LIGHTS) * G;
      const oy = Math.floor(i / LIGHTS) * G;
      for (let y = 0; y < G; y++) px.set(values.subarray(i * G * G + y * G, i * G * G + (y + 1) * G), (oy + y) * LIGHTS * G + ox);
    }
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.light);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    if (rows !== this.lightRows) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, LIGHTS * G, rows * G, 0, gl.RED, gl.UNSIGNED_BYTE, px);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      this.lightRows = rows;
    } else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, LIGHTS * G, rows * G, gl.RED, gl.UNSIGNED_BYTE, px);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.activeTexture(gl.TEXTURE0);
  }

  begin(w: number, h: number, dpr: number, bg: RGB, dark = 0) {
    const gl = this.gl;
    this.dpr = dpr;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.clearColor(...bg, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    this.prog.use();
    const u = this.prog.u;
    gl.uniform2f(u("uRes"), w, h);
    gl.uniform3f(u("uBg"), ...bg);
    gl.uniform1f(u("uDark"), dark);
    gl.uniform1i(u("uMini"), 0);
    gl.uniform1i(u("uHi"), 1);
    gl.uniform1i(u("uLight"), 2);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.tex.mini);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.light);
    gl.activeTexture(gl.TEXTURE0);
  }

  // Fill an outline with an image. `size` is its longer side on screen, which
  // decides if the large texture is needed.
  image(poly: number[], fit: Fit, id: string, size: number, o: { alpha?: number; light?: number; tint?: RGB; tinted?: number } = {}) {
    const layer = this.tex.layer(id);
    let hi: WebGLTexture | null = null;
    let mix = 0;
    if (size * this.dpr > 84) {
      const large = this.tex.large(id);
      if (large) {
        hi = large.tex;
        mix = large.mix;
      }
    }
    this.fan(poly, fit, layer, hi, mix, o.light ?? -1, o.alpha ?? 1, layer < 0 ? [0.9, 0.9, 0.9] : (o.tint ?? [1, 1, 1]), o.tinted ?? 0);
  }

  fill(poly: number[], color: RGB, alpha = 1, soft = 0.5) {
    this.fan(poly, NONE, -1, null, 0, -1, alpha, color, 1, soft);
  }

  private fan(poly: number[], f: Fit, layer: number, hi: WebGLTexture | null, mix: number, light: number, alpha: number, c: RGB, ca: number, soft = 0.5) {
    const n = poly.length / 2;
    if (n < 3 || alpha < 0.004) return;
    const need = hi && mix > 0 ? hi : null;
    if ((need && this.hi && this.hi !== need) || (this.n + n * 9) * F > this.data.length) this.flush();
    if (need) this.hi = need;
    const e = soft / this.dpr;
    let cx = 0;
    let cy = 0;
    for (let i = 0; i < n; i++) {
      cx += poly[i * 2] / n;
      cy += poly[i * 2 + 1] / n;
    }
    const put = (x: number, y: number, a: number) => {
      const d = this.data;
      const k = this.n++ * F;
      d[k] = x * this.dpr; d[k + 1] = y * this.dpr;
      d[k + 2] = f.u + (x - f.x) * f.sx; d[k + 3] = f.v + (y - f.y) * f.sy;
      d[k + 4] = layer; d[k + 5] = need ? mix : 0; d[k + 6] = light; d[k + 7] = a;
      d[k + 8] = c[0]; d[k + 9] = c[1]; d[k + 10] = c[2]; d[k + 11] = ca;
    };
    // Points move along the mean of their edges' normals: in for the solid part,
    // out for the soft edge.
    let px = poly[n * 2 - 2];
    let py = poly[n * 2 - 1];
    const nx: number[] = [];
    const ny: number[] = [];
    for (let i = 0; i < n; i++) {
      const x = poly[i * 2];
      const y = poly[i * 2 + 1];
      const j = ((i + 1) % n) * 2;
      let ax = y - py;
      let ay = px - x;
      const al = Math.hypot(ax, ay) || 1;
      let bx = poly[j + 1] - y;
      let by = x - poly[j];
      const bl = Math.hypot(bx, by) || 1;
      ax /= al; ay /= al; bx /= bl; by /= bl;
      const mx = ax + bx;
      const my = ay + by;
      const ml = Math.hypot(mx, my) || 1;
      nx.push(mx / ml);
      ny.push(my / ml);
      px = x;
      py = y;
    }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const ix = poly[i * 2] - nx[i] * e;
      const iy = poly[i * 2 + 1] - ny[i] * e;
      const jx = poly[j * 2] - nx[j] * e;
      const jy = poly[j * 2 + 1] - ny[j] * e;
      const ox = poly[i * 2] + nx[i] * e;
      const oy = poly[i * 2 + 1] + ny[i] * e;
      const qx = poly[j * 2] + nx[j] * e;
      const qy = poly[j * 2 + 1] + ny[j] * e;
      put(cx, cy, alpha); put(ix, iy, alpha); put(jx, jy, alpha);
      put(ix, iy, alpha); put(ox, oy, 0); put(jx, jy, alpha);
      put(jx, jy, alpha); put(ox, oy, 0); put(qx, qy, 0);
    }
  }

  // A line around an outline, inside it.
  ring(poly: number[], width: number, color: RGB, alpha = 1, inner: number[] = []) {
    const n = poly.length / 2;
    if (n < 3 || alpha < 0.004) return;
    if ((this.n + n * 6) * F > this.data.length) this.flush();
    let cx = 0;
    let cy = 0;
    for (let i = 0; i < n; i++) {
      cx += poly[i * 2] / n;
      cy += poly[i * 2 + 1] / n;
    }
    inner.length = 0;
    for (let i = 0; i < n; i++) {
      const dx = poly[i * 2] - cx;
      const dy = poly[i * 2 + 1] - cy;
      const l = Math.hypot(dx, dy) || 1;
      inner.push(poly[i * 2] - (dx / l) * width, poly[i * 2 + 1] - (dy / l) * width);
    }
    const put = (x: number, y: number) => {
      const k = this.n++ * F;
      this.data.set([x * this.dpr, y * this.dpr, 0, 0, -1, 0, -1, alpha, ...color, 1], k);
    };
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      put(poly[i * 2], poly[i * 2 + 1]); put(poly[j * 2], poly[j * 2 + 1]); put(inner[i * 2], inner[i * 2 + 1]);
      put(inner[i * 2], inner[i * 2 + 1]); put(poly[j * 2], poly[j * 2 + 1]); put(inner[j * 2], inner[j * 2 + 1]);
    }
  }

  flush() {
    if (this.n === 0) return;
    const gl = this.gl;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data, 0, this.n * F);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.hi ?? this.tex.blank);
    gl.activeTexture(gl.TEXTURE0);
    gl.drawArrays(gl.TRIANGLES, 0, this.n);
    gl.bindVertexArray(null);
    this.n = 0;
    this.hi = null;
  }
}

const NONE: Fit = { x: 0, y: 0, sx: 0, sy: 0, u: 0, v: 0 };

export function roundRect(x: number, y: number, w: number, h: number, r: number, out: number[] = []): number[] {
  out.length = 0;
  const q = Math.min(r, w / 2, h / 2);
  for (const [cx, cy, a] of [[x + w - q, y + q, -Math.PI / 2], [x + w - q, y + h - q, 0], [x + q, y + h - q, Math.PI / 2], [x + q, y + q, Math.PI]]) {
    for (let i = 0; i <= 6; i++) out.push(cx + Math.cos(a + (i / 6) * (Math.PI / 2)) * q, cy + Math.sin(a + (i / 6) * (Math.PI / 2)) * q);
  }
  return out;
}
