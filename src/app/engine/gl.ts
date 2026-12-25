// Small WebGL2 helpers.

export type GL = WebGL2RenderingContext;

export interface Program {
  use(): void;
  u: (name: string) => WebGLUniformLocation | null;
}

interface Building {
  p: WebGLProgram;
  shaders: WebGLShader[];
}

// Start compiling. Nothing here waits for the driver.
export function begin(gl: GL, vs: string, fs: string): Building {
  const p = gl.createProgram()!;
  const shaders = ([[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const).map(([type, src]) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    gl.attachShader(p, s);
    return s;
  });
  gl.linkProgram(p);
  return { p, shaders };
}

// True when the program can be used without waiting. Browsers that cannot tell
// answer true.
export function built(gl: GL, b: Building): boolean {
  const ext = gl.getExtension("KHR_parallel_shader_compile");
  return ext ? !!gl.getProgramParameter(b.p, ext.COMPLETION_STATUS_KHR) : true;
}

export function program(gl: GL, vs: string, fs: string, from = begin(gl, vs, fs)): Program {
  const { p, shaders } = from;
  if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) {
    throw new Error(`Shader: ${shaders.map((s) => gl.getShaderInfoLog(s)).join(" ")} ${gl.getProgramInfoLog(p)}`);
  }
  const cache = new Map<string, WebGLUniformLocation | null>();
  return {
    use: () => gl.useProgram(p),
    u: (name) => {
      if (!cache.has(name)) cache.set(name, gl.getUniformLocation(p, name));
      return cache.get(name)!;
    },
  };
}

const FLOATS = 16;

// Collects sprites and draws them in order. Sprites that only need the atlas
// share one call; a hi-res texture ends the batch.
export class SpriteBatch {
  private data = new Float32Array(FLOATS * 512);
  private n = 0;
  private buffer: WebGLBuffer;
  private vao: WebGLVertexArrayObject;
  private bound: WebGLTexture | null = null;

  constructor(private gl: GL, quad: WebGLBuffer, private blank: WebGLTexture) {
    this.buffer = gl.createBuffer()!;
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);
    for (let i = 0; i < 4; i++) {
      gl.enableVertexAttribArray(1 + i);
      gl.vertexAttribPointer(1 + i, 4, gl.FLOAT, false, FLOATS * 4, i * 16);
      gl.vertexAttribDivisor(1 + i, 1);
    }
    gl.bindVertexArray(null);
  }

  add(
    x: number, y: number, hw: number, hh: number, rot: number, radius: number, alpha: number, shadow: number,
    layer: number, hi: WebGLTexture | null, hiMix: number, ring: number, dim: number,
    color: [number, number, number, number] = [0, 0, 0, 1]
  ) {
    if (alpha < 0.004) return;
    const needs = hi && hiMix > 0 ? hi : null;
    if ((needs && this.bound && this.bound !== needs) || this.n === 512) this.flush();
    if (needs) this.bound = needs;
    const o = this.n++ * FLOATS;
    const d = this.data;
    d[o] = x; d[o + 1] = y; d[o + 2] = hw; d[o + 3] = hh;
    d[o + 4] = rot; d[o + 5] = radius; d[o + 6] = alpha; d[o + 7] = shadow;
    d[o + 8] = layer; d[o + 9] = needs ? hiMix : 0; d[o + 10] = ring; d[o + 11] = dim;
    d[o + 12] = color[0]; d[o + 13] = color[1]; d[o + 14] = color[2]; d[o + 15] = color[3];
  }

  flush() {
    if (this.n === 0) return;
    const gl = this.gl;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data, 0, this.n * FLOATS);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.bound ?? this.blank);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.n);
    gl.bindVertexArray(null);
    this.n = 0;
    this.bound = null;
  }
}
