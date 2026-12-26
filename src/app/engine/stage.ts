// The stage: one WebGL canvas that holds the table, the tray and everything
// that moves between them. It owns the camera, the gestures and the springs.
// The document (store) says where things belong; the stage moves them there.
//
// Rules that keep it continuous:
//   - every displayed value is a spring, so a new target never restarts a move;
//   - an object that disappears and one that appears with the same image are
//     the same thing: the new one takes over position and speed;
//   - a finger always wins over an animation.

import { labToRgb } from "../colour";
import { between } from "../synth";
import { session, type SessionState } from "../session";
import { store, TILE } from "../store";
import { rankByVector } from "../space";
import { clamp, isVersion, lerp, smoothstep, type Placed } from "../types";
import { program, SpriteBatch, type GL, type Program } from "./gl";
import { cloud, cloudPoint, colour, spiral, tall, tasteField, wall, type Pattern, type Slot, type View } from "./patterns";
import { FULL_VS, GOO_FS, GOO_MAX, GROUND_FS, SPRITE_FS, SPRITE_VS } from "./shaders";
import { Specimens } from "./specimen";
import { project, rubber, Spring, type Feel } from "./spring";
import { Textures } from "./textures";
import { Player } from "../play/player";
import { tune } from "./tune";

const GROUND: [number, number, number] = [0.949, 0.949, 0.945];
const HEADER = 66; // tray header, in px
const MIN_ZOOM = 0.22;
const MAX_ZOOM = 3.2;
const TAP_SLOP = 7;
const DOUBLE_TAP = 300;
const LONG_PRESS = 260;
// A click in the tray picks an image, however slow the click is. Only a finger
// that rests this long lifts the image out, because a finger also scrolls.
const LIFT = 440;
// Versions around their direction, as shares of the tile's width.
const BUD = { tile: 0.6, size: 0.52, ring: 0.7 };
const STILL: Feel = { stiffness: 900, damping: 1 };

type Role = "object" | "source" | "bud" | "near" | "carry";

interface Node {
  key: string;
  role: Role;
  owner: string; // object id it belongs to (itself for an object)
  thing: string; // image id, or version id for a direction
  live: boolean; // drawn by a live specimen
  x: Spring; // table units
  y: Spring;
  w: Spring;
  rot: Spring;
  alpha: Spring;
  lift: Spring;
  ring: Spring;
  dim: Spring;
  aspect: number;
  z: number;
  held: boolean;
  going: boolean;
  at?: number; // place on the strand between two sources, 0..1
}

interface PoolNode {
  thing: string;
  from: Slot;
  m: Spring;
  wait: number;
  now: Slot;
  layer: number;
}

interface Finger {
  id: number;
  x: number;
  y: number;
}

type Press =
  | { kind: "nodes"; nodes: Map<string, { dx: number; dy: number }>; lead: string; moved: boolean; wasSelected: boolean }
  | { kind: "empty"; moved: boolean; lasso: { x: number; y: number }[] | null }
  | { kind: "goo"; ids: string[]; moved: boolean; nodes: Map<string, { dx: number; dy: number }> }
  | { kind: "tray"; index: number; axis: "none" | "tray" | "sheet"; a0: number; b0: number; s0: number }
  | { kind: "pinch"; d: number; zoom: number; wx: number; wy: number; node: { key: string; w: number; rot: number; angle: number } | null; tray: boolean };

interface Rect {
  l: number;
  t: number;
  r: number;
  b: number;
}

export interface FrameHooks {
  fuse?: HTMLElement | null;
  lasso?: SVGPathElement | null;
  sheet?: HTMLElement | null;
  bin?: HTMLElement | null;
}

const buzz = (ms: number) => {
  try {
    navigator.vibrate?.(ms);
  } catch {
    // Not allowed before the first tap.
  }
};

const reduced = typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

export class Stage {
  hooks: FrameHooks = {};
  dockInset = 110; // height the dock covers, set by React
  safeTop = 0;
  safeBottom = 0;
  onCombine: ((objectId: string) => void) | null = null;

  private gl: GL;
  private tex: Textures;
  specimens: Specimens;
  player: Player;
  private batch!: SpriteBatch;
  private sprite!: Program;
  private ground!: Program;
  private goo!: Program;
  private full!: WebGLVertexArrayObject;

  private W = 1;
  private H = 1;
  private dpr = 1;
  private raf = 0;
  private inFrame = false;
  private sharpness = 2.5; // pixel ratio limit; lowered on a phone that cannot keep up
  private slow = 0;
  private again = false;
  private last = 0;
  private dead = false;
  private lost = false;

  private nodes = new Map<string, Node>();
  private pool = new Map<string, PoolNode>();
  private origins = new Map<string, { x: number; y: number; w: number; vx: number; vy: number; rot: number }>();
  private pattern: Pattern | null = null;
  private patternKey = "";
  private things: string[] = [];
  private order: number[] = [];
  private aspects: number[] = [];

  // Two cameras: one for the open table, one for the strip above the tray. The
  // height of the tray mixes them, so a finger on the tray scrubs the view.
  private camA = { x: new Spring(0), y: new Spring(0), z: new Spring(0) };
  private camB = { x: new Spring(0), y: new Spring(0), z: new Spring(0) };
  private coasting = false;
  private sheet = new Spring(0);
  private sheetHeld = false;
  private trayA = new Spring(0);
  private trayB = new Spring(0);
  private trayZ = new Spring(0);
  private trayCoast = false;
  private hover: { x: number; y: number } | null = null;

  private links = new Map<string, { a: string; b: string; s: Spring }>();
  private liveLinks: [string, string][] | null = null;
  private fingers = new Map<number, Finger>();
  private press: Press | null = null;
  private pressAt = { x: 0, y: 0, t: 0 };
  private movedAt = 0;
  private lastTap = { key: "", t: 0 };
  private fuse = { target: "", p: 0, x: 0, y: 0 };
  private speed = { x: 0, y: 0, px: 0, py: 0 };
  private tint: [number, number, number] = [...GROUND];
  private squeeze = new Spring(1);
  private nearCache = { key: "", list: [] as { id: string; at: number }[] };
  private marks = new Map<string, HTMLElement>();
  private markSize = new Map<string, number>();
  private tableId = "";
  private known = 0; // images seen so far
  private wasOpen = false;
  private countAtOpen = 0;
  private unsub: (() => void)[] = [];

  constructor(private canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, premultipliedAlpha: true, powerPreference: "high-performance" });
    if (!gl) throw new Error("This browser has no WebGL2.");
    this.gl = gl;
    this.tex = new Textures(gl, store.lib, (id) => {
      this.specimens.touch(id);
      this.wake();
    });
    this.specimens = new Specimens(gl, store.lib, this.tex, () => store.doc);
    this.player = new Player(gl, this.tex, () => this.wake());
    this.setup();
    store.lib.onSubject = (id) => this.tex.again(id);
    this.tex.load().catch((err) => {
      console.error(err);
      session.set({ status: "Images did not load" });
    });

    this.unsub.push(store.subscribe(() => this.wake()), session.subscribe(() => this.wake()));
    const on = <K extends keyof HTMLElementEventMap>(k: K, fn: (e: HTMLElementEventMap[K]) => void, o?: AddEventListenerOptions) => {
      canvas.addEventListener(k, fn, o);
      this.unsub.push(() => canvas.removeEventListener(k, fn));
    };
    const onContext = (k: "webglcontextlost" | "webglcontextrestored", fn: (e: Event) => void) => {
      canvas.addEventListener(k, fn);
      this.unsub.push(() => canvas.removeEventListener(k, fn));
    };
    on("pointerdown", this.down);
    on("pointermove", this.move);
    on("pointerup", this.up);
    on("pointercancel", this.cancel);
    on("pointerleave", (e) => {
      if (e.pointerType === "mouse") this.hover = null;
      this.player.leave();
      this.wake();
    });
    on("wheel", this.wheel, { passive: false });
    on("contextmenu", (e) => e.preventDefault());
    onContext("webglcontextlost", (e) => {
      e.preventDefault();
      this.lost = true;
    });
    onContext("webglcontextrestored", () => {
      this.lost = false;
      this.setup();
      this.tex.restore();
      this.player.restore();
      this.wake();
    });
    this.resize();
    this.wake();
    const warm = () => {
      if (this.dead) return;
      const idle = this.tex.ready && !this.press && !this.raf;
      if (!(idle && this.specimens.warm())) setTimeout(warm, 160);
    };
    setTimeout(warm, 400);
  }

  private setup() {
    const gl = this.gl;
    const quad = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.full = gl.createVertexArray()!;
    gl.bindVertexArray(this.full);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    this.sprite = program(gl, SPRITE_VS, SPRITE_FS);
    this.ground = program(gl, FULL_VS, GROUND_FS);
    this.goo = program(gl, FULL_VS, GOO_FS);
    this.batch = new SpriteBatch(gl, quad, this.tex.blank);
    this.specimens.setup(this.full);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  pixels = (id: string) => this.tex.pixels(id);
  crowd = () => this.tex.crowd();

  dispose() {
    this.dead = true;
    cancelAnimationFrame(this.raf);
    for (const fn of this.unsub) fn();
    this.tex.play(null);
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    this.W = Math.max(1, r.width);
    this.H = Math.max(1, r.height);
    this.dpr = Math.min(window.devicePixelRatio || 1, this.sharpness);
    this.canvas.width = Math.round(this.W * this.dpr);
    this.canvas.height = Math.round(this.H * this.dpr);
    const open = this.detent(session.state.sheet);
    if (!this.sheetHeld) this.sheet.jump(open);
    this.patternKey = "";
    this.wake();
  }

  // Ask for a frame. Changes made during a frame (a drag writes to the store)
  // extend the running loop; they must never start a second one.
  wake() {
    if (this.inFrame) {
      this.again = true;
      return;
    }
    if (this.raf || this.dead) return;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  // React hands over elements that follow something on the stage.
  mark = (key: string) => (el: HTMLElement | null) => {
    if (el) this.marks.set(key, el);
    else this.marks.delete(key);
    this.markSize.delete(key);
    this.wake();
  };

  // ---- geometry -----------------------------------------------------------------

  private detent(s: SessionState["sheet"]): number {
    if (s === "closed") return 0;
    const full = this.H - this.safeTop - 58;
    if (s === "full") return full;
    return Math.min(full, Math.max(this.H * 0.62, 360));
  }

  private get sheetTop() {
    return this.H - this.sheet.x;
  }

  private get openness() {
    return clamp(this.sheet.x / Math.max(1, this.detent("half")));
  }

  private get cam(): { x: number; y: number; z: number } {
    const t = this.openness;
    const A = this.camA;
    const B = this.camB;
    return { x: lerp(A.x.x, B.x.x, t), y: lerp(A.y.x, B.y.x, t), z: Math.exp(lerp(A.z.x, B.z.x, t)) };
  }

  private toScreen(x: number, y: number, c = this.cam) {
    return { x: (x - c.x) * c.z + this.W / 2, y: (y - c.y) * c.z + this.H / 2 };
  }

  private toTable(x: number, y: number, c = this.cam) {
    return { x: (x - this.W / 2) / c.z + c.x, y: (y - this.H / 2) / c.z + c.y };
  }

  private view(): View {
    const top = this.sheetTop + HEADER;
    const base = this.H - this.detent(session.state.sheet === "full" ? "full" : "half") + HEADER;
    return { w: this.W, top, h: this.H - base - 84 - this.safeBottom, a: this.trayA.x, b: this.trayB.x, z: Math.exp(this.trayZ.x), touch: this.hover };
  }

  private size(n: Pick<Node, "w" | "aspect">, w = n.w.x) {
    return { hw: w / 2, hh: w / n.aspect / 2 };
  }

  private objectRect(o: Placed): Rect {
    const aspect = o.kind === "image" ? store.aspect(o.ref) : 1;
    let hw = o.w / 2;
    let hh = o.w / aspect / 2;
    const chosen = session.state.selection.length === 1 && session.state.selection[0] === o.id;
    if (o.kind === "direction") {
      if (session.state.buds === o.id) hw = hh = o.w * (BUD.ring + BUD.size / 2);
      else {
        hw += chosen ? 92 : 14;
        hh += chosen ? 74 : 26;
      }
    }
    return { l: o.x - hw, t: o.y - hh, r: o.x + hw, b: o.y + hh };
  }

  private bounds(ids?: string[]): Rect | null {
    const list = store.table.objects.filter((o) => !ids || ids.includes(o.id)).map((o) => this.objectRect(o));
    if (list.length === 0) return null;
    return list.reduce((a, b) => ({ l: Math.min(a.l, b.l), t: Math.min(a.t, b.t), r: Math.max(a.r, b.r), b: Math.max(a.b, b.b) }));
  }

  // The camera that shows a rectangle inside the free part of the screen.
  private fitting(rect: Rect | null, top: number, bottom: number, max = 1.15): { x: number; y: number; z: number } {
    const free = Math.max(60, bottom - top);
    if (!rect) return { x: 0, y: (this.H / 2 - (top + bottom) / 2) / 1, z: 1 };
    const z = clamp(Math.min((this.W - 28) / Math.max(1, rect.r - rect.l), free / Math.max(1, rect.b - rect.t)), MIN_ZOOM, max);
    return { x: (rect.l + rect.r) / 2, y: (rect.t + rect.b) / 2 + (this.H / 2 - (top + bottom) / 2) / z, z };
  }

  private aimCamera(cam: typeof this.camA, to: { x: number; y: number; z: number }, jump = false) {
    this.coasting = false;
    for (const [s, v] of [[cam.x, to.x], [cam.y, to.y], [cam.z, Math.log(to.z)]] as [Spring, number][]) {
      if (jump) s.jump(v);
      else s.to = v;
    }
  }

  frameAll(jump = false) {
    this.aimCamera(this.camA, this.fitting(this.bounds(), this.safeTop + 64, this.H - this.dockInset - 14), jump);
    this.wake();
  }

  // Bring objects into the free area. Used when a direction is opened.
  reveal(ids: string[], max = 1.3) {
    const rect = this.bounds(ids);
    if (rect) this.aimCamera(this.camA, this.fitting(rect, this.safeTop + 60, this.H - this.dockInset - 12, max));
    this.wake();
  }

  // Move the least that keeps these objects off the dock and on the screen.
  keepClear(ids: string[]) {
    const rect = this.bounds(ids);
    if (!rect || this.openness > 0.1) return;
    const z = Math.exp(this.camA.z.to);
    const top = this.safeTop + 62;
    const bottom = this.H - this.dockInset;
    if ((rect.b - rect.t) * z > bottom - top || (rect.r - rect.l) * z > this.W - 20) return this.reveal(ids, Math.exp(this.camA.z.x));
    const place = (lo: number, hi: number, cam: Spring, half: number, min: number, max: number) => {
      const a = (lo - cam.to) * z + half;
      const b = (hi - cam.to) * z + half;
      if (b > max) cam.to += (b - max) / z;
      else if (a < min) cam.to -= (min - a) / z;
    };
    this.coasting = false;
    place(rect.t, rect.b, this.camA.y, this.H / 2, top, bottom);
    place(rect.l, rect.r, this.camA.x, this.W / 2, 10, this.W - 10);
    this.wake();
  }

  // ---- syncing the document -------------------------------------------------------

  private make(key: string, role: Role, owner: string, thing: string, x: number, y: number, w: number, rot = 0): Node {
    return {
      key, role, owner, thing, live: false, x: new Spring(x), y: new Spring(y), w: new Spring(w), rot: new Spring(rot),
      alpha: new Spring(1), lift: new Spring(0), ring: new Spring(0), dim: new Spring(0), aspect: 1, z: 0, held: false, going: false,
    };
  }

  private sync() {
    if (store.lib.items.length !== this.known) {
      this.known = store.lib.items.length;
      this.tex.adopt();
    }
    const s = session.state;
    const table = store.table;
    const want = new Set<string>();
    const fresh: Node[] = [];
    if (table.id !== this.tableId) {
      const first = this.tableId === "";
      this.tableId = table.id;
      this.links.clear();
      this.frameAll(first);
    }

    const need = (key: string, role: Role, owner: string, thing: string): Node => {
      want.add(key);
      let n = this.nodes.get(key);
      if (!n) {
        n = this.make(key, role, owner, thing, 0, 0, 0);
        n.alpha.jump(0);
        fresh.push(n);
        this.nodes.set(key, n);
      }
      n.going = false;
      n.thing = thing;
      return n;
    };

    const single = s.selection.length === 1 ? s.selection[0] : null;
    const goals = new Map<Node, { x: number; y: number; w: number; rot: number }>();
    table.objects.forEach((o, i) => {
      const isDir = o.kind === "direction";
      const v = isDir ? (s.peek?.dir === o.ref ? store.direction(o.ref)?.versions.find((q) => q.id === s.peek!.version) : undefined) ?? store.current(o.ref) : undefined;
      if (isDir && !v) return;
      const n = need(o.id, "object", o.id, isDir ? v!.id : o.ref);
      n.aspect = isDir ? 1 : store.aspect(o.ref);
      const chosen = s.selection.includes(o.id);
      n.z = i * 10 + (chosen ? 4000 : 0);
      n.live = isDir;
      n.ring.to = chosen && !s.dragging && s.focus !== o.id && !s.use ? 1 : 0;
      const apart = !!s.use || (s.focus && s.focus !== o.id) || (s.buds && s.buds !== o.id);
      n.dim.to = s.use ? 1 : apart ? 0.86 : 0;
      const budding = s.buds === o.id;
      if (!n.held) goals.set(n, budding ? { x: o.x, y: o.y, w: o.w * BUD.tile, rot: 0 } : o);
      if (!isDir) return;

      const from = v!.by === "vary" && !this.specimens.tile(o.id) ? store.direction(o.ref)?.versions.find((q) => v!.parents.includes(q.id)) : undefined;
      this.specimens.aim(o.id, v!, from);

      // The sources stay attached to their direction. Selected: spread out,
      // sized by influence. Otherwise: tucked under the edge.
      const open = single === o.id && !budding && !s.use;
      const cx = n.held ? n.x.x : o.x;
      const cy = n.held ? n.y.x : o.y;
      v!.sources.forEach((src, k) => {
        const q = need(`${o.id}/${src.ref}`, "source", o.id, src.ref);
        q.aspect = isVersion(src.ref) ? 1 : store.aspect(src.ref);
        q.z = n.z - 1 - k * 0.01;
        q.dim.to = n.dim.to;
        if (q.held) return;
        // Left to right over the top, in the order of the blend slider.
        const angle = Math.PI + (Math.PI * k) / Math.max(1, v!.sources.length - 1);
        const long = open ? 34 + 62 * src.weight : 46;
        const w = q.aspect >= 1 ? long : long * q.aspect;
        const side = o.w / 2 / Math.max(Math.abs(Math.cos(angle)), Math.abs(Math.sin(angle)));
        const reach = open ? Math.min(side, o.w * 0.6) + 14 + long / 2 : budding ? o.w * BUD.tile * 0.3 : o.w / 2 - 12;
        goals.set(q, { x: cx + Math.cos(angle) * reach, y: cy + Math.sin(angle) * reach, w, rot: open ? 0 : Math.cos(angle) * 0.12 });
      });

      // Versions in bud around the tile.
      if (budding) {
        const buds = this.budsOf(o.ref);
        buds.forEach((b, k) => {
          const q = need(`${o.id}~${b.id}`, "bud", o.id, b.id);
          q.z = n.z + 1 + k * 0.01;
          q.ring.to = b.id === store.direction(o.ref)!.current ? 1 : 0;
          if (q.held) return;
          const angle = -Math.PI / 2 + ((k + 0.5) * 2 * Math.PI) / buds.length;
          goals.set(q, { x: cx + Math.cos(angle) * o.w * BUD.ring, y: cy + Math.sin(angle) * o.w * BUD.ring, w: o.w * BUD.size, rot: 0 });
        });
      }

      // Images from the board that lie between two sources.
      if (open && s.dial === "blend" && !s.dragging && v!.sources.length === 2) {
        const t = v!.sources[1].weight;
        for (const b of this.strand(v!.sources[0].ref, v!.sources[1].ref)) {
          const q = need(`${o.id}+${b.id}`, "near", o.id, b.id);
          q.aspect = store.aspect(b.id);
          q.at = b.at;
          const close = Math.exp(-(((b.at - t) / 0.13) ** 2));
          q.z = n.z + 1 + close;
          if (q.held) continue;
          const angle = Math.PI + Math.PI * lerp(0.13, 0.87, b.at);
          const long = 30 + 34 * close;
          const reach = o.w / 2 + 50 + 10 * close;
          goals.set(q, { x: cx + Math.cos(angle) * reach, y: cy + Math.sin(angle) * reach * 1.02, w: q.aspect >= 1 ? long : long * q.aspect, rot: 0 });
        }
      }
    });
    if (this.nodes.has("carry")) want.add("carry");

    // Whatever left the document hands its place to what arrived with the same
    // image; the rest fades.
    for (const n of fresh) {
      const goal = goals.get(n) ?? { x: 0, y: 0, w: 60, rot: 0 };
      const hint = this.origins.get(n.role === "object" ? n.thing : n.key);
      const heir = [...this.nodes.values()].find((q) => !want.has(q.key) && !q.going && q.thing === n.thing && q.role !== "near");
      if (hint && n.role === "object") {
        n.x.jump(hint.x);
        n.y.jump(hint.y);
        n.w.jump(hint.w);
        n.rot.jump(hint.rot);
        n.alpha.jump(1);
        n.x.v = hint.vx;
        n.y.v = hint.vy;
        this.origins.delete(n.thing);
      } else if (heir) {
        for (const k of ["x", "y", "w", "rot", "alpha", "lift", "dim"] as const) n[k] = heir[k];
        this.nodes.delete(heir.key);
      } else if (n.owner !== n.key && this.nodes.has(n.owner)) {
        const o = this.nodes.get(n.owner)!;
        n.x.jump(o.x.x);
        n.y.jump(o.y.x);
        n.w.jump(goal.w * 0.5);
        n.alpha.jump(n.role === "near" ? 0 : 1);
      } else {
        // A copy comes out of its original; anything else grows in place.
        const twin = [...this.nodes.values()].find((q) => q !== n && q.role === "object" && q.thing === n.thing && !fresh.includes(q));
        n.x.jump(twin?.x.x ?? goal.x);
        n.y.jump(twin?.y.x ?? goal.y);
        n.w.jump(goal.w * (twin ? 1 : 0.72));
        n.rot.jump(goal.rot);
        if (twin) n.alpha.jump(1);
      }
    }
    this.origins.clear();
    for (const [n, g] of goals) {
      n.x.to = g.x;
      n.y.to = g.y;
      n.w.to = g.w;
      n.rot.to = g.rot;
      n.alpha.to = s.use ? 0 : 1; // the pieces take the place of the table
    }
    for (const n of this.nodes.values()) {
      if (want.has(n.key) || n.going) continue;
      n.going = true;
      n.held = false;
      n.alpha.to = 0;
      n.w.to = n.w.x * (n.role === "object" ? 0.7 : 0.4);
      n.ring.to = 0;
      const o = this.nodes.get(n.owner);
      if (n.role !== "object" && o) {
        n.x.to = o.x.to;
        n.y.to = o.y.to;
      }
    }
  }

  budsOf(dir: string) {
    const list = (store.direction(dir)?.versions ?? []).filter((v) => v.by === "vary" && !v.rejected);
    return list.slice(-6);
  }

  private strand(a: string, b: string) {
    const key = `${a}|${b}|${store.lib.items.length}`;
    if (this.nearCache.key !== key) {
      const A = store.lib.material(store.doc, a)?.fused;
      const B = store.lib.material(store.doc, b)?.fused;
      const skip = new Set([...store.lib.images(store.doc, a), ...store.lib.images(store.doc, b)]);
      this.nearCache = { key, list: A && B ? between(A, B, store.lib.items.slice(0, store.lib.boardSize), skip, 7) : [] };
    }
    return this.nearCache.list;
  }

  // ---- tray ----------------------------------------------------------------------

  private syncTray() {
    const s = session.state;
    if (s.kind !== "tray") return;
    const lib = store.lib;
    const tasteRev = s.pattern === "taste" ? store.log.length : 0;
    const key = [s.pattern, s.near, s.query?.text, lib.items.length, lib.unread.size, this.W, this.H, s.pattern === "saved" ? store.doc.saved.join() : "", tasteRev, s.pattern === "colour" ? lib.colourRev : 0, this.tex.ready].join("|");
    if (key === this.patternKey) return;
    const firstTime = this.patternKey === "" && this.pool.size === 0;
    const sameKind = this.patternKey.split("|")[0] === s.pattern;
    this.patternKey = key;

    const versions = s.pattern === "saved" ? store.doc.saved.filter(isVersion) : [];
    this.things = [...lib.items.map((it) => it.id), ...versions];
    this.aspects = this.things.map((t) => store.aspect(t));
    this.order = this.rank();

    // Keep what is on screen as the start of the morph.
    const top = this.sheetTop;
    this.pool.forEach((n) => {
      n.from = { ...n.now, y: n.now.y - top };
      n.m.jump(0);
    });
    this.things.forEach((t, i) => {
      if (!this.pool.has(t)) {
        const from = { x: this.W / 2, y: HEADER + 200, w: 6, alpha: 0, fade: 0, depth: 0 };
        this.pool.set(t, { thing: t, from, m: new Spring(0), wait: 0, now: { ...from }, layer: i });
      }
    });
    const present = new Set(this.things);
    for (const k of this.pool.keys()) if (!present.has(k)) this.pool.delete(k);
    this.order.forEach((i, k) => (this.pool.get(this.things[i])!.wait = reduced ? 0 : Math.min(k, 40) * (firstTime ? 0.012 : 0.004)));
    for (const n of this.pool.values()) n.m.to = 1;

    if (s.pattern === "wall" || s.pattern === "saved") this.pattern = wall(this.aspects, this.order, this.W);
    else if (s.pattern === "spiral") this.pattern = spiral(this.aspects, this.order, this.W);
    else if (s.pattern === "cloud") this.pattern = cloud(this.aspects, lib, this.order);
    else if (s.pattern === "colour") this.pattern = colour(this.aspects, lib, this.order);
    else this.pattern = tasteField(this.aspects, lib, store.taste, this.order);
    if (!sameKind || s.near || s.query) {
      this.trayA.jump(0);
      this.trayB.jump(s.pattern === "cloud" ? 60 : 0);
      this.trayZ.jump(0);
    }
  }

  private rank(): number[] {
    const s = session.state;
    const lib = store.lib;
    if (s.pattern === "saved") return store.doc.saved.map((r) => this.things.indexOf(r)).filter((i) => i >= 0);
    const all = lib.items.map((_, i) => i);
    if (s.query) return s.query.order.filter((i) => i < lib.items.length);
    if (s.near) {
      const m = lib.material(store.doc, s.near);
      if (m?.fused) {
        const own = lib.indexOf(s.near);
        const ranked = rankByVector(m.fused, lib.items).filter((i) => i !== own);
        return own >= 0 ? [own, ...ranked] : ranked;
      }
    }
    // Default: what someone is drawn to comes earlier, with a share of chance,
    // so the tray never closes in on itself.
    const day = Math.floor(Date.now() / 864e5);
    const chance = (i: number) => {
      const x = Math.sin((i + 1) * 91.17 + day * 7.31) * 43758.5453;
      return x - Math.floor(x);
    };
    const aff = store.taste.affinity;
    const recent = (i: number) => (i >= lib.boardSize ? 2 : 0);
    return all.sort((a, b) => recent(b) + aff[b] * 0.9 + chance(b) - (recent(a) + aff[a] * 0.9 + chance(a)));
  }

  private trayHit(x: number, y: number): number {
    const v = this.view();
    if (y < v.top - 6) return -1;
    let best = -1;
    let depth = -Infinity;
    this.things.forEach((t, i) => {
      const n = this.pool.get(t);
      if (!n || n.now.alpha < 0.2 || n.now.w < 8) return;
      const hw = n.now.w / 2;
      const hh = hw / this.aspects[i];
      const slop = Math.max(0, 15 - Math.min(hw, hh));
      if (Math.abs(x - n.now.x) <= hw + slop && Math.abs(y - n.now.y) <= hh + slop && n.now.depth > depth) {
        depth = n.now.depth;
        best = i;
      }
    });
    return best;
  }

  // A tap in the tray puts the image on the table; a second tap takes it off.
  private toggleFromTray(i: number) {
    const thing = this.things[i];
    if (!isVersion(thing) && store.table.objects.some((o) => o.kind === "image" && o.ref === thing)) {
      store.unplace(thing);
      this.refit();
      return;
    }
    const n = this.pool.get(thing)!;
    const at = this.toTable(n.now.x, n.now.y);
    this.origins.set(thing, { x: at.x, y: at.y, w: n.now.w / this.cam.z, vx: 0, vy: 0, rot: 0 });
    const aspect = this.aspects[i];
    const spot = this.freeSpot(isVersion(thing) ? TILE : undefined, aspect);
    store.place(thing, spot.x, spot.y);
    buzz(6);
    this.refit();
  }

  private refit() {
    this.aimCamera(this.camB, this.fitting(this.bounds(), this.safeTop + 58, this.H - this.detent("half") - 14));
  }

  // The nearest empty place to the middle of the table.
  freeSpot(w = 150, aspect = 1): { x: number; y: number } {
    const rects = store.table.objects.map((o) => this.objectRect(o));
    if (rects.length === 0) return { x: 0, y: 0 };
    const hw = w / 2 + 12;
    const hh = w / aspect / 2 + 12;
    const cx = rects.reduce((s, r) => s + (r.l + r.r) / 2, 0) / rects.length;
    const cy = rects.reduce((s, r) => s + (r.t + r.b) / 2, 0) / rects.length;
    for (let k = 0; k < 900; k++) {
      const r = 9 * Math.sqrt(k);
      const a = k * 2.39996;
      const x = cx + Math.cos(a) * r * 1.0;
      const y = cy + Math.sin(a) * r * 1.15;
      if (rects.every((q) => x + hw <= q.l || x - hw >= q.r || y + hh <= q.t || y - hh >= q.b)) return { x, y };
    }
    return { x: cx, y: cy + 400 };
  }

  // ---- sheet ---------------------------------------------------------------------

  private sheetFrom = 0;
  sheetGrab() {
    this.sheetHeld = true;
    this.sheetFrom = this.sheet.x;
    if (this.openness < 0.02 && session.state.kind === "tray") this.refitJump();
    this.wake();
  }
  sheetDrag(up: number) {
    const max = this.detent("full");
    let x = this.sheetFrom + up;
    if (x > max) x = max + rubber(x - max, this.H);
    if (x < 0) x = 0;
    this.sheet.track(x, 1 / 60);
    this.wake();
  }
  sheetRelease(velocityUp: number) {
    this.sheetHeld = false;
    this.sheet.v = velocityUp;
    const end = this.sheet.x + project(velocityUp, 0.985);
    const near = (["closed", "half", "full"] as const).map((k) => ({ k, d: Math.abs(this.detent(k) - end) })).sort((a, b) => a.d - b.d)[0].k;
    session.set({ sheet: near });
    this.sheet.to = this.detent(near);
    this.wake();
  }

  private refitJump() {
    const to = session.state.kind === "detail" || session.state.kind === "take" ? this.fitting(this.bounds(session.state.selection), this.safeTop + 58, this.H - this.detent("half") - 14)
      : this.fitting(this.bounds(), this.safeTop + 58, this.H - this.detent("half") - 14);
    this.aimCamera(this.camB, to, true);
  }

  // ---- hit testing ---------------------------------------------------------------

  private hit(x: number, y: number, skip?: Set<string>): Node | null {
    const p = this.toTable(x, y);
    const slop = 8 / this.cam.z;
    let best: Node | null = null;
    let score = -Infinity;
    for (const n of this.nodes.values()) {
      if (n.going || n.alpha.x < 0.3 || n.dim.to > 0.5 || skip?.has(n.key)) continue;
      const { hw, hh } = this.size(n);
      const c = Math.cos(-n.rot.x);
      const s = Math.sin(-n.rot.x);
      const dx = p.x - n.x.x;
      const dy = p.y - n.y.x;
      const lx = Math.abs(dx * c - dy * s) - hw;
      const ly = Math.abs(dx * s + dy * c) - hh;
      const inside = lx <= 0 && ly <= 0;
      const small = Math.min(hw, hh) < 30;
      if (!inside && !(small && lx <= slop && ly <= slop)) continue;
      const q = n.z + (inside ? 0 : -5000);
      if (q > score) {
        score = q;
        best = n;
      }
    }
    return best;
  }

  private rectOf(n: Node): Rect {
    const { hw, hh } = this.size(n);
    return { l: n.x.x - hw, t: n.y.x - hh, r: n.x.x + hw, b: n.y.x + hh };
  }

  private gap(a: Rect, b: Rect): number {
    const dx = Math.max(0, a.l - b.r, b.l - a.r);
    const dy = Math.max(0, a.t - b.b, b.t - a.b);
    return Math.hypot(dx, dy);
  }

  private overlap(a: Rect, b: Rect): number {
    const w = Math.min(a.r, b.r) - Math.max(a.l, b.l);
    const h = Math.min(a.b, b.b) - Math.max(a.t, b.t);
    if (w <= 0 || h <= 0) return 0;
    return (w * h) / Math.min((a.r - a.l) * (a.b - a.t), (b.r - b.l) * (b.b - b.t));
  }

  // Objects connected by hand to this one, directly or through others.
  cluster(id: string): string[] {
    const seen = new Set([id]);
    const queue = [id];
    while (queue.length) {
      const at = queue.pop()!;
      for (const [a, b] of store.table.links) {
        const other = a === at ? b : b === at ? a : null;
        if (other && !seen.has(other)) {
          seen.add(other);
          queue.push(other);
        }
      }
    }
    return [...seen];
  }

  private gooHit(x: number, y: number): string[] | null {
    const p = this.toTable(x, y);
    for (const [a, b] of store.table.links) {
      const A = this.nodes.get(a);
      const B = this.nodes.get(b);
      if (!A || !B) continue;
      const q = this.neck(this.rectOf(A), this.rectOf(B));
      const ab = { x: q.bx - q.ax, y: q.by - q.ay };
      const t = clamp(((p.x - q.ax) * ab.x + (p.y - q.ay) * ab.y) / Math.max(1, ab.x ** 2 + ab.y ** 2));
      if (Math.hypot(p.x - q.ax - ab.x * t, p.y - q.ay - ab.y * t) < 26 / this.cam.z + 6) return this.cluster(a);
    }
    return null;
  }

  // The closest points of two rectangles; where they face each other, the
  // middle of the shared side.
  private neck(a: Rect, b: Rect) {
    const axis = (al: number, ar: number, bl: number, br: number): [number, number] => {
      if (ar < bl) return [ar, bl];
      if (br < al) return [al, br];
      const m = (Math.max(al, bl) + Math.min(ar, br)) / 2;
      return [m, m];
    };
    const [ax, bx] = axis(a.l, a.r, b.l, b.r);
    const [ay, by] = axis(a.t, a.b, b.t, b.b);
    return { ax, ay, bx, by };
  }

  // ---- gestures ------------------------------------------------------------------

  private local(e: PointerEvent | WheelEvent) {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private mouse = false; // the press is from a mouse
  private lifted = -1; // the tray image that this press lifted out

  // What a click would do here.
  private point(x: number, y: number) {
    const at = y > this.sheetTop ? session.state.kind === "tray" && this.trayHit(x, y) >= 0 : !!this.hit(x, y);
    this.canvas.style.cursor = at ? "pointer" : "";
  }

  private down = (e: PointerEvent) => {
    const { x, y } = this.local(e);
    if (e.pointerType === "mouse" && e.button !== 0) return;
    this.canvas.setPointerCapture?.(e.pointerId);
    this.fingers.set(e.pointerId, { id: e.pointerId, x, y });
    this.hover = null;
    if (this.fingers.size === 2) return this.startPinch();
    if (this.fingers.size > 2) return;
    this.pressAt = { x, y, t: e.timeStamp };
    this.mouse = e.pointerType === "mouse";
    this.lifted = -1;
    if (this.player.on) return this.player.down(x, y, this.mouse);
    this.speed = { x: 0, y: 0, px: x, py: y };
    this.coasting = false;

    if (y > this.sheetTop) {
      if (session.state.kind !== "tray") return;
      this.trayCoast = false;
      this.trayA.to = this.trayA.x;
      this.trayB.to = this.trayB.x;
      this.trayA.v = this.trayB.v = 0;
      this.press = { kind: "tray", index: this.trayHit(x, y), axis: "none", a0: this.trayA.x, b0: this.trayB.x, s0: this.sheet.x };
      return this.wake();
    }
    // Stop a moving camera where it is.
    const c = this.cam;
    for (const cam of [this.camA, this.camB]) for (const s of [cam.x, cam.y, cam.z]) s.jump(s.x);
    const n = this.hit(x, y);
    if (n) {
      const s = session.state;
      const lead = n.key;
      const keys = n.role === "object" && s.selection.includes(n.key) ? s.selection : [n.key];
      const p = this.toTable(x, y, c);
      const grab = new Map<string, { dx: number; dy: number }>();
      for (const k of keys) {
        const q = this.nodes.get(k);
        if (q) grab.set(k, { dx: q.x.x - p.x, dy: q.y.x - p.y });
      }
      this.press = { kind: "nodes", nodes: grab, lead, moved: false, wasSelected: s.selection.includes(n.key) };
      n.lift.to = 0.5;
    } else {
      const ids = this.gooHit(x, y);
      if (ids) {
        const p = this.toTable(x, y, c);
        const grab = new Map<string, { dx: number; dy: number }>();
        for (const k of ids) {
          const q = this.nodes.get(k);
          if (q) grab.set(k, { dx: q.x.x - p.x, dy: q.y.x - p.y });
        }
        this.press = { kind: "goo", ids, moved: false, nodes: grab };
      } else this.press = { kind: "empty", moved: false, lasso: null };
    }
    this.wake();
  };

  private startPinch() {
    const [a, b] = [...this.fingers.values()];
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const tray = mid.y > this.sheetTop;
    const was = this.press;
    let node: Extract<Press, { kind: "pinch" }>["node"] = null;
    if (was?.kind === "nodes" && !tray) {
      // The second finger turns and sizes the object the first one holds.
      const n = this.nodes.get(was.lead);
      if (n && n.role === "object") node = { key: n.key, w: n.w.x, rot: n.rot.x, angle: Math.atan2(b.y - a.y, b.x - a.x) };
      if (was.moved || node) this.endDrag(false);
    }
    const p = this.toTable(mid.x, mid.y);
    this.press = { kind: "pinch", d: Math.hypot(a.x - b.x, a.y - b.y), zoom: tray ? this.trayZ.x : Math.log(this.cam.z), wx: p.x, wy: p.y, node, tray };
    if (node) this.nodes.get(node.key)!.held = true;
    this.wake();
  }

  private move = (e: PointerEvent) => {
    const { x, y } = this.local(e);
    const f = this.fingers.get(e.pointerId);
    if (this.player.on) {
      if (f && this.fingers.size === 1) this.player.move(x, y);
      else if (!f && e.pointerType === "mouse") this.canvas.style.cursor = this.player.hover(x, y) ? "pointer" : "";
      return;
    }
    if (!f) {
      if (e.pointerType === "mouse") {
        this.hover = y > this.sheetTop + HEADER && session.state.kind === "tray" ? { x, y } : null;
        this.point(x, y);
        this.wake();
      }
      return;
    }
    f.x = x;
    f.y = y;
    this.wake();
    const gap = clamp((e.timeStamp - this.movedAt) / 1000, 0.004, 0.1);
    this.movedAt = e.timeStamp;
    const p = this.press;
    if (!p) return;
    const dx = x - this.pressAt.x;
    const dy = y - this.pressAt.y;
    const far = Math.hypot(dx, dy) > TAP_SLOP;
    if (far && this.mouse) this.canvas.style.cursor = "grabbing"; // only once it is a drag

    if (p.kind === "pinch") return this.pinch(p);
    if (p.kind === "nodes") {
      if (!p.moved && far) this.startDrag(p);
      return;
    }
    if (p.kind === "goo") {
      if (!p.moved && far) {
        p.moved = true;
        for (const k of p.nodes.keys()) this.nodes.get(k)!.held = true;
      }
      return;
    }
    if (p.kind === "empty") {
      if (p.lasso) {
        const q = this.toTable(x, y);
        const l = p.lasso[p.lasso.length - 1];
        if (!l || Math.hypot(q.x - l.x, q.y - l.y) > 5 / this.cam.z) p.lasso.push(q);
        return;
      }
      if (!p.moved && far) p.moved = true;
      if (p.moved) this.pan(x - this.speed.px, y - this.speed.py);
      return;
    }
    // Tray. A mouse has a wheel to scroll with, so it can pull an image out.
    if (this.mouse && p.index >= 0 && y < this.sheetTop - 6) return this.liftFromTray(p.index, x, y);
    if (p.axis === "none" && far) {
      const down = dy > 0 && Math.abs(dy) > Math.abs(dx) * 1.2;
      const flat = session.state.pattern === "wall" || session.state.pattern === "saved";
      p.axis = down && flat && this.trayA.x <= 0.5 ? "sheet" : "tray";
      if (p.axis === "sheet") this.sheetGrab();
    }
    if (p.axis === "sheet") this.sheetDrag(-dy);
    else if (p.axis === "tray") this.dragTray(p, dx, dy, gap);
  };

  private dragTray(p: Extract<Press, { kind: "tray" }>, dx: number, dy: number, dt: number) {
    const v = this.view();
    const lim = this.pattern?.limits(v);
    if (!lim) return;
    const k = session.state.pattern;
    let a = p.a0;
    let b = p.b0;
    if (k === "wall" || k === "saved") a -= dy;
    else if (k === "spiral") a -= (dy + dx * 0.6) / 30;
    else {
      const way = k === "cloud" ? 1 : -1;
      a += dx * way;
      b += dy * way;
    }
    const hold = (x: number, [lo, hi]: [number, number], size: number) => (x < lo ? lo + rubber(x - lo, size) : x > hi ? hi + rubber(x - hi, size) : x);
    const unit = k === "spiral" ? 12 : this.H;
    this.trayA.track(hold(a, lim.a, unit), dt);
    this.trayB.track(hold(b, lim.b, this.H), dt);
  }

  private pan(dx: number, dy: number) {
    const z = this.cam.z;
    // Move whichever camera is on show; both when the tray is part-way.
    const t = this.openness;
    for (const [cam, share] of [[this.camA, t < 0.5 ? 1 : 0], [this.camB, t >= 0.5 ? 1 : 0]] as const) {
      if (!share) continue;
      cam.x.jump(cam.x.x - dx / z);
      cam.y.jump(cam.y.x - dy / z);
    }
  }

  private pinch(p: Extract<Press, { kind: "pinch" }>) {
    const [a, b] = [...this.fingers.values()];
    if (!a || !b) return;
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const ratio = d / Math.max(1, p.d);
    if (p.tray) {
      if (this.pattern?.wide) this.trayZ.jump(clamp(p.zoom + Math.log(ratio), -0.4, 1.7));
      return;
    }
    if (p.node) {
      const n = this.nodes.get(p.node.key);
      if (!n) return;
      const at = this.toTable(mid.x, mid.y);
      n.w.jump(clamp(p.node.w * ratio, 48, 620));
      let turn = Math.atan2(b.y - a.y, b.x - a.x) - p.node.angle;
      turn = Math.atan2(Math.sin(turn), Math.cos(turn));
      const rot = p.node.rot + turn;
      n.rot.jump(Math.abs(rot) < 0.06 ? 0 : rot); // settles upright
      n.x.jump(at.x);
      n.y.jump(at.y);
      return;
    }
    const lo = Math.log(MIN_ZOOM);
    const hi = Math.log(MAX_ZOOM);
    let z = p.zoom + Math.log(ratio);
    if (z < lo) z = lo + rubber(z - lo, 1);
    if (z > hi) z = hi + rubber(z - hi, 1);
    const cam = this.openness < 0.5 ? this.camA : this.camB;
    cam.z.jump(z);
    cam.x.jump(p.wx - (mid.x - this.W / 2) / Math.exp(z));
    cam.y.jump(p.wy - (mid.y - this.H / 2) / Math.exp(z));
  }

  private startDrag(p: Extract<Press, { kind: "nodes" }>) {
    p.moved = true;
    const lead = this.nodes.get(p.lead);
    if (!lead) return;
    if (session.state.focus) session.set({ focus: null });
    if (lead.role === "near") {
      // Taken from the strand: from here on it is a new object.
      this.carry(lead.thing, lead.x.x, lead.y.x, lead.w.x);
      this.nodes.get("carry")!.aspect = lead.aspect;
      return;
    }
    for (const k of p.nodes.keys()) {
      const n = this.nodes.get(k);
      if (!n) continue;
      n.held = true;
      n.lift.to = 1;
      n.z = 9000 + n.z * 0.001;
    }
    session.set({ dragging: true });
    buzz(4);
  }

  // Hold an image that is not on the table yet.
  private carry(thing: string, x: number, y: number, w: number) {
    const n = this.make("carry", "carry", "carry", thing, x, y, w);
    n.aspect = isVersion(thing) ? 1 : store.aspect(thing);
    n.held = true;
    n.lift.to = 1;
    n.z = 9500;
    n.w.to = isVersion(thing) ? 120 : clamp(Math.sqrt(150 * 150 * n.aspect), 84, 230);
    this.nodes.set("carry", n);
    this.press = { kind: "nodes", nodes: new Map([["carry", { dx: 0, dy: 0 }]]), lead: "carry", moved: true, wasSelected: false };
    session.set({ dragging: true });
    buzz(8);
  }

  // The tray stays open until the image is carried over its edge.
  private liftFromTray(index: number, x: number, y: number) {
    const n = this.pool.get(this.things[index])!;
    const from = this.mouse ? { x, y } : n.now;
    const at = this.toTable(from.x, from.y);
    this.lifted = index;
    this.trayA.v = this.trayB.v = 0;
    this.carry(n.thing, at.x, at.y, n.now.w / this.cam.z);
  }

  private up = (e: PointerEvent) => {
    const f = this.fingers.get(e.pointerId);
    if (!f) return;
    this.fingers.delete(e.pointerId);
    if (this.player.on) {
      if (this.fingers.size === 0) this.player.up(this.local(e).x, this.local(e).y, e.timeStamp - this.pressAt.t < 480 || this.mouse);
      return;
    }
    const p = this.press;
    if (this.mouse) this.point(f.x, f.y);
    if (!p) return;
    this.wake();
    if (p.kind === "pinch") return this.endPinch(p);
    if (this.fingers.size > 0) return;
    this.press = null;
    // Event times, not handler times: a slow frame must not turn a tap into a hold.
    const quick = e.timeStamp - this.pressAt.t < 480;

    if (p.kind === "tray") return this.endTray(p, quick, e.timeStamp - this.movedAt > 90);
    if (p.kind === "empty") {
      if (p.lasso) return this.endLasso(p.lasso);
      if (p.moved) return this.throwCamera();
      if (quick) this.tapEmpty();
      return;
    }
    if (p.kind === "goo") {
      if (p.moved) this.commitMove([...p.nodes.keys()], null);
      else if (quick) session.select(p.ids);
      return;
    }
    if (p.moved && this.lifted >= 0 && Math.hypot(f.x - this.pressAt.x, f.y - this.pressAt.y) < TAP_SLOP * 2) {
      // Lifted but not carried anywhere: a slow tap.
      this.endDrag(false);
      return this.toggleFromTray(this.lifted);
    }
    if (p.moved) return this.endDrag(true);
    const n = this.nodes.get(p.lead);
    if (n) n.lift.to = 0;
    if (n && (quick || this.mouse)) this.tapNode(n, e.timeStamp);
  };

  private cancel = (e: PointerEvent) => {
    this.fingers.delete(e.pointerId);
    if (this.player.on) return this.player.cancel();
    const p = this.press;
    if (p?.kind === "pinch") return this.endPinch(p);
    this.press = null;
    if (p?.kind === "nodes" && p.moved) this.endDrag(false);
    if (p?.kind === "tray" && p.axis === "sheet") this.sheetRelease(0);
    this.wake();
  };

  private endPinch(p: Extract<Press, { kind: "pinch" }>) {
    this.press = null;
    if (p.node) {
      const n = this.nodes.get(p.node.key);
      if (n) {
        n.held = false;
        n.lift.to = 0;
        store.settle(new Map([[n.key, { x: n.x.x, y: n.y.x, w: n.w.x, rot: n.rot.x }]]), null);
      }
    } else if (!p.tray) {
      const cam = this.openness < 0.5 ? this.camA : this.camB;
      cam.z.to = clamp(cam.z.x, Math.log(MIN_ZOOM), Math.log(MAX_ZOOM));
    }
    // The finger that stays down goes on as a pan.
    const rest = [...this.fingers.values()][0];
    if (rest && !p.tray) {
      this.press = { kind: "empty", moved: true, lasso: null };
      this.pressAt = { x: rest.x, y: rest.y, t: 0 };
      this.speed = { x: 0, y: 0, px: rest.x, py: rest.y };
    }
  }

  private endTray(p: Extract<Press, { kind: "tray" }>, quick: boolean, rested: boolean) {
    if (rested) this.trayA.v = this.trayB.v = this.speed.y = 0; // held still, so nothing is thrown
    if (p.axis === "sheet") return this.sheetRelease(-this.speed.y);
    if (p.axis === "none") {
      if ((quick || this.mouse) && p.index >= 0) this.toggleFromTray(p.index);
      return;
    }
    const lim = this.pattern!.limits(this.view());
    const flow = session.state.pattern === "spiral";
    let a = this.trayA.x + project(this.trayA.v, flow ? 0.985 : 0.992);
    const b = this.trayB.x + project(this.trayB.v, 0.992);
    if (flow) a = Math.round(a); // an image always ends in the middle
    this.trayA.to = clamp(a, ...lim.a);
    this.trayB.to = clamp(b, ...lim.b);
    this.trayCoast = true;
  }

  private throwCamera() {
    const cam = this.openness < 0.5 ? this.camA : this.camB;
    const z = this.cam.z;
    const r = this.bounds() ?? { l: -100, r: 100, t: -100, b: 100 };
    cam.x.v = -this.speed.x / z;
    cam.y.v = -this.speed.y / z;
    // Never lose the table: the view may not leave its contents behind.
    cam.x.to = clamp(cam.x.x + project(cam.x.v, 0.99), r.l - (this.W * 0.35) / z, r.r + (this.W * 0.35) / z);
    cam.y.to = clamp(cam.y.x + project(cam.y.v, 0.99), r.t - (this.H * 0.35) / z, r.b + (this.H * 0.35) / z);
    this.coasting = true;
  }

  private tapEmpty() {
    const s = session.state;
    if (s.use) return;
    if (s.focus) return session.set({ focus: null });
    if (s.buds) return session.set({ buds: null });
    if (s.sheet !== "closed") return session.set({ sheet: "closed" });
    session.select([]);
  }

  private tapNode(n: Node, now: number) {
    const s = session.state;
    const again = this.lastTap.key === n.key && now - this.lastTap.t < DOUBLE_TAP;
    this.lastTap = { key: again ? "" : n.key, t: now };
    if (n.role === "bud") {
      const o = store.object(n.owner);
      if (o) store.choose(o.ref, n.thing);
      return buzz(6);
    }
    if (n.role === "near" || n.role === "source") {
      if (n.role === "source") return session.set({ selection: [n.owner], dial: "blend" });
      this.origins.set(n.thing, { x: n.x.x, y: n.y.x, w: n.w.x, vx: 0, vy: 0, rot: 0 });
      const spot = this.freeSpot(150, n.aspect);
      store.place(n.thing, spot.x, spot.y);
      this.reveal([n.owner, store.table.objects[store.table.objects.length - 1].id]);
      return buzz(6);
    }
    const o = store.object(n.key);
    if (!o) return;
    if (again) return this.focus(n.key);
    if (s.focus) return session.set({ focus: null });
    if (s.selection.includes(n.key)) session.select(s.selection.filter((k) => k !== n.key));
    else {
      session.select([...s.selection, n.key]);
      if (o.kind === "direction" && s.selection.length === 0 && s.sheet === "closed") requestAnimationFrame(() => this.reveal([n.key]));
    }
  }

  focus(id: string) {
    const o = store.object(id);
    if (!o) return;
    if (!session.state.focus) this.before = { x: this.camA.x.to, y: this.camA.y.to, z: Math.exp(this.camA.z.to) };
    session.set({ focus: id, selection: [id], buds: null, sheet: "closed" });
    store.signal("look", [store.refOf(o)]);
    requestAnimationFrame(() => {
      const aspect = o.kind === "image" ? store.aspect(o.ref) : 1;
      const rect = { l: o.x - o.w / 2, r: o.x + o.w / 2, t: o.y - o.w / aspect / 2, b: o.y + o.w / aspect / 2 };
      this.aimCamera(this.camA, this.fitting(rect, this.safeTop + 70, this.H - this.dockInset - 18, 6));
      this.wake();
    });
  }

  private before: { x: number; y: number; z: number } | null = null; // the view to go back to

  private endLasso(path: { x: number; y: number }[]) {
    const inside = (x: number, y: number) => {
      let c = false;
      for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
        const A = path[i];
        const B = path[j];
        if (A.y > y !== B.y > y && x < ((B.x - A.x) * (y - A.y)) / (B.y - A.y) + A.x) c = !c;
      }
      return c;
    };
    const ids = path.length > 4 ? store.table.objects.filter((o) => inside(o.x, o.y)).map((o) => o.id) : [];
    session.select(ids);
    if (ids.length) buzz(8);
  }

  private linksAfter(ids: Set<string>): [string, string][] {
    // Links after a move: near ones join, stretched ones break.
    const kept = store.table.links.filter(([a, b]) => {
      if (ids.has(a) === ids.has(b)) return true;
      const A = this.nodes.get(a);
      const B = this.nodes.get(b);
      return A && B && this.gap(this.rectOf(A), this.rectOf(B)) < tune.links.stretch;
    });
    for (const id of ids) {
      const A = this.nodes.get(id);
      if (!A) continue;
      for (const o of store.table.objects) {
        if (ids.has(o.id) || kept.some((l) => l.includes(id) && l.includes(o.id))) continue;
        const B = this.nodes.get(o.id);
        if (B && this.gap(this.rectOf(A), this.rectOf(B)) < tune.links.reach) kept.push([id, o.id]);
      }
    }
    return kept;
  }

  private commitMove(keys: string[], links: [string, string][] | null) {
    const moved = new Map<string, Partial<Placed>>();
    for (const k of keys) {
      const n = this.nodes.get(k);
      if (!n) continue;
      n.held = false;
      n.lift.to = 0;
      moved.set(k, { x: n.x.x + clamp(project(n.x.v, 0.94), -90, 90), y: n.y.x + clamp(project(n.y.v, 0.94), -90, 90) });
    }
    if (links) for (const m of moved.keys()) if (links.some((l) => l.includes(m))) Object.assign(moved.get(m)!, { x: this.nodes.get(m)!.x.x, y: this.nodes.get(m)!.y.x });
    store.settle(moved, links);
  }

  private endDrag(drop: boolean) {
    const p = this.press?.kind === "nodes" ? this.press : this.dragged;
    const keys = p ? [...p.nodes.keys()] : [...this.nodes.values()].filter((n) => n.held).map((n) => n.key);
    const over = session.state.over;
    session.set({ dragging: false, over: null });
    const links = this.liveLinks;
    this.liveLinks = null;
    this.fuse = { target: "", p: 0, x: 0, y: 0 };
    this.squeeze.to = 1;
    const lead = this.nodes.get(p?.lead ?? keys[0]);
    if (!lead) return;
    for (const k of keys) {
      const n = this.nodes.get(k);
      if (!n) continue;
      n.held = false;
      n.lift.to = 0;
    }

    if (lead.role === "carry") {
      this.nodes.delete("carry");
      if (!drop || over === "bin") return;
      this.origins.set(lead.thing, { x: lead.x.x, y: lead.y.x, w: lead.w.x, vx: lead.x.v * 0.5, vy: lead.y.v * 0.5, rot: lead.rot.x });
      if (this.dropInTray(lead)) return;
      const id = store.place(lead.thing, lead.x.x, lead.y.x);
      if (session.state.sheet !== "closed") session.set({ sheet: "closed" }); // dropped just over the edge
      const linked = (links ?? []).map(([a, b]) => [a === "carry" ? id : a, b === "carry" ? id : b] as [string, string]);
      if (linked.length !== store.table.links.length) store.settle(new Map([[id, {}]]), linked);
      return;
    }
    if (lead.role === "source") return this.dropSource(lead);
    if (lead.role === "bud") return this.dropBud(lead, over === "bin");
    if (over === "bin" && drop) {
      store.remove(keys);
      session.select(session.state.selection.filter((k) => !keys.includes(k)));
      return buzz(12);
    }
    this.commitMove(keys, links);
  }
  private dragged: Extract<Press, { kind: "nodes" }> | null = null;

  // In the taste field, moving an image toward the middle or the edge corrects
  // the model by hand.
  private dropInTray(n: Node): boolean {
    const p = this.toScreen(n.x.x, n.y.x);
    if (this.openness < 0.5 || p.y < this.sheetTop + 20) return false;
    this.origins.clear();
    if (session.state.pattern !== "taste") return true;
    const v = this.view();
    const r = (x: number, y: number) => Math.hypot(x - v.w / 2 + v.a, y - (v.top + v.h * 0.48) + v.b);
    const from = this.pool.get(n.thing)?.now;
    if (from) this.correct(r(p.x, p.y) - r(from.x, from.y), [n.thing]);
    return true;
  }

  correct(change: number, ids: string[], word?: string) {
    if (Math.abs(change) < 18) return;
    store.signal(change < 0 ? "nearer" : "further", ids, word ? { word } : {});
    store.emit();
    buzz(6);
  }

  private dropSource(n: Node) {
    const o = store.object(n.owner);
    const tile = this.nodes.get(n.owner);
    if (!o || !tile) return;
    const d = Math.hypot(n.x.x - tile.x.x, n.y.x - tile.y.x);
    if (d > o.w / 2 + 120) {
      if (store.draft) store.draft = null;
      this.origins.set(n.thing, { x: n.x.x, y: n.y.x, w: n.w.x, vx: n.x.v * 0.5, vy: n.y.v * 0.5, rot: n.rot.x });
      const id = store.detach(o.id, n.thing, n.x.x, n.y.x);
      buzz(12);
      if (!store.object(o.id)) session.select(id ? [] : []);
    } else store.keepDraft("blend");
  }

  private dropBud(n: Node, bin: boolean) {
    const o = store.object(n.owner);
    const tile = this.nodes.get(n.owner);
    if (!o || !tile) return;
    if (bin) return store.rejectVersion(o.ref, n.thing);
    const at = this.toScreen(n.x.x, n.y.x);
    const under = this.hit(at.x, at.y, new Set([n.key]));
    if (under && under.owner === o.id && (under.role === "bud" || under.role === "object")) {
      const other = under.role === "bud" ? under.thing : store.direction(o.ref)!.current;
      if (store.cross(o.ref, n.thing, other)) buzz(12);
      return;
    }
    if (Math.hypot(n.x.x - tile.x.x, n.y.x - tile.y.x) > o.w * (BUD.ring + 0.42)) {
      this.origins.set(n.thing, { x: n.x.x, y: n.y.x, w: n.w.x, vx: 0, vy: 0, rot: 0 });
      const id = store.branch(o.ref, n.thing, n.x.x, n.y.x);
      const node = this.make(id, "object", id, n.thing, n.x.x, n.y.x, n.w.x);
      node.aspect = 1;
      this.nodes.set(id, node);
      session.set({ buds: null, selection: [] });
      requestAnimationFrame(() => this.frameAll());
      buzz(12);
    }
  }

  combine(ids: string[]) {
    const parts = ids.map((id) => this.nodes.get(id)).filter((n): n is Node => !!n);
    if (parts.length < 2) return;
    const x = parts.reduce((s, n) => s + n.x.x, 0) / parts.length;
    const y = parts.reduce((s, n) => s + n.y.x, 0) / parts.length;
    for (const n of parts) n.held = false;
    const id = store.combine(ids, x, y);
    if (!id) return;
    const node = this.make(id, "object", id, store.current(store.object(id)!.ref)!.id, x, y, 24);
    this.nodes.set(id, node);
    session.set({ selection: [id], dial: "mix", buds: null, focus: null, sheet: "closed" });
    requestAnimationFrame(() => this.reveal([id]));
    buzz(18);
    this.onCombine?.(id);
  }

  private wheel = (e: WheelEvent) => {
    e.preventDefault();
    const { x, y } = this.local(e);
    this.wake();
    if (this.player.on) return this.player.wheel(e.deltaY);
    if (y > this.sheetTop && session.state.kind === "tray" && this.pattern) {
      const lim = this.pattern.limits(this.view());
      this.trayCoast = false;
      if (e.ctrlKey && this.pattern.wide) return void this.trayZ.jump(clamp(this.trayZ.x - e.deltaY * 0.01, -0.4, 1.7));
      const k = session.state.pattern;
      const unit = k === "spiral" ? 1 / 60 : 1;
      const sign = k === "cloud" ? -1 : 1;
      this.trayA.jump(clamp(this.trayA.x + (k === "wall" || k === "saved" || k === "spiral" ? e.deltaY * unit : e.deltaX * sign), ...lim.a));
      if (k !== "wall" && k !== "saved" && k !== "spiral") this.trayB.jump(clamp(this.trayB.x + e.deltaY * sign, ...lim.b));
      return;
    }
    const cam = this.openness < 0.5 ? this.camA : this.camB;
    this.coasting = false;
    if (e.ctrlKey || e.metaKey) {
      const p = this.toTable(x, y);
      const z = clamp(cam.z.x - e.deltaY * 0.008, Math.log(MIN_ZOOM), Math.log(MAX_ZOOM));
      cam.z.jump(z);
      cam.x.jump(p.x - (x - this.W / 2) / Math.exp(z));
      cam.y.jump(p.y - (y - this.H / 2) / Math.exp(z));
    } else this.pan(-e.deltaX, -e.deltaY);
  };

  // ---- frame ---------------------------------------------------------------------

  private frame = (t: number) => {
    this.raf = 0;
    if (this.dead || this.lost) return;
    const dt = clamp((t - this.last) / 1000, 0.001, 1 / 24);
    this.slow = t - this.last > 26 ? this.slow + 1 : Math.max(0, this.slow - 0.5);
    if (this.slow > 24 && this.sharpness > 1.25) {
      this.sharpness = Math.max(1.25, Math.min(this.sharpness, this.dpr) * 0.78);
      this.slow = 0;
      this.dpr = Math.min(window.devicePixelRatio || 1, this.sharpness);
      this.canvas.width = Math.round(this.W * this.dpr);
      this.canvas.height = Math.round(this.H * this.dpr);
    }
    this.last = t;
    this.inFrame = true;
    this.again = false;
    let busy = false;
    try {
      if (this.player.covers) {
        // Only the open way of playing is drawn; the table waits as it is.
        busy = this.player.step(dt, this.W, this.H, this.safeTop + 66, this.dockInset + 2);
        busy = this.tex.step(dt) || busy;
        this.player.draw(this.canvas.width, this.canvas.height, this.dpr, this.H);
      } else {
      busy = this.hold(dt);
      this.sync();
      this.syncTray();
      busy = this.advance(dt) || busy;
      // The table is out of sight behind the pieces; its tiles catch up after.
      if (!session.state.use) busy = this.specimens.step(dt) || busy;
      busy = this.tex.step(dt) || busy;
      this.draw();
      this.place();
      }
    } finally {
      this.inFrame = false;
    }
    if (busy || this.press || this.again) this.raf = requestAnimationFrame(this.frame);
  };

  // Everything that depends on a finger being down.
  private hold(dt: number): boolean {
    const f = [...this.fingers.values()][0];
    const p = this.press;
    if (!f || !p) {
      this.dragged = null;
      return false;
    }
    const vx = (f.x - this.speed.px) / dt;
    const vy = (f.y - this.speed.py) / dt;
    this.speed = { x: lerp(this.speed.x, vx, 0.35), y: lerp(this.speed.y, vy, 0.35), px: f.x, py: f.y };
    const age = performance.now() - this.pressAt.t;

    if (p.kind === "empty" && !p.moved && !p.lasso && age > LONG_PRESS) {
      p.lasso = [this.toTable(f.x, f.y)];
      buzz(8);
    }
    if (p.kind === "tray" && p.axis === "none" && p.index >= 0 && !this.mouse && age > LIFT) {
      this.liftFromTray(p.index, f.x, f.y);
      return true;
    }
    if (p.kind === "goo" && p.moved) {
      const q = this.toTable(f.x, f.y);
      for (const [k, g] of p.nodes) {
        const n = this.nodes.get(k);
        n?.x.track(q.x + g.dx, dt);
        n?.y.track(q.y + g.dy, dt);
      }
    }
    if (p.kind !== "nodes" || !p.moved) return true;
    this.dragged = p;
    this.edgePan(f, dt);
    const q = this.toTable(f.x, f.y);
    for (const [k, g] of p.nodes) {
      const n = this.nodes.get(k);
      if (!n) continue;
      if (n.role === "carry") {
        // Slides up from under the finger so it can be seen.
        g.dy = lerp(g.dy, (-n.w.x / n.aspect) * 0.28, 1 - Math.exp(-dt * 9));
      }
      n.x.track(q.x + g.dx, dt);
      n.y.track(q.y + g.dy, dt);
      const base = store.object(k)?.rot ?? 0;
      n.rot.to = base + clamp((this.speed.x / 1000) * 0.16, -0.22, 0.22) * tune.motion.tilt * (n.role === "source" ? 0 : 1);
    }
    const lead = this.nodes.get(p.lead);
    if (!lead) return true;
    if (lead.role === "carry" && session.state.sheet !== "closed" && f.y < this.sheetTop - 10) session.set({ sheet: "closed" });

    // Bin.
    const bin = this.hooks.bin?.getBoundingClientRect();
    const over = bin && Math.hypot(f.x - bin.left - bin.width / 2, f.y - bin.top - bin.height / 2) < 46 && lead.role !== "source" ? "bin" : null;
    if (over !== session.state.over) {
      session.set({ over });
      if (over) buzz(6);
    }
    this.squeeze.to = over ? 0.3 : 1;

    if (lead.role === "source") {
      // Distance is influence: push a source in to hear more of it.
      const o = store.object(lead.owner);
      const v = o && store.current(o.ref);
      const tile = this.nodes.get(lead.owner);
      if (o && v && tile) {
        const d = Math.hypot(lead.x.x - tile.x.x, lead.y.x - tile.y.x);
        const share = clamp(1 - (d - o.w * 0.3) / (o.w * 0.2 + 95), 0.04, 0.96);
        const rest = v.sources.filter((s) => s.ref !== lead.thing).reduce((s, x) => s + x.weight, 0) || 1;
        const now = v.sources.find((x) => x.ref === lead.thing)?.weight ?? 0;
        if (d < o.w / 2 + 120 && Math.abs(now - share) > 0.002) store.draftWith(o.ref, { sources: v.sources.map((s) => (s.ref === lead.thing ? { ...s, weight: share } : { ...s, weight: (s.weight / rest) * (1 - share) })) });
      }
      return true;
    }
    if (lead.role === "bud") return true;

    const ids = new Set(p.nodes.keys());
    const next = over ? store.table.links.filter(([a, b]) => ids.has(a) === ids.has(b)) : this.linksAfter(ids);
    if (this.liveLinks && next.length !== this.liveLinks.length) buzz(5);
    this.liveLinks = next;
    this.pressTogether(lead, ids, dt, !!over);
    return true;
  }

  // Press one thing onto another and stay: they combine.
  private pressTogether(lead: Node, ids: Set<string>, dt: number, blocked: boolean) {
    let target: Node | null = null;
    let best = 0.2;
    if (!blocked && this.openness < 0.4) {
      const r = this.rectOf(lead);
      for (const o of store.table.objects) {
        if (ids.has(o.id)) continue;
        const n = this.nodes.get(o.id);
        const v = n && this.overlap(r, this.rectOf(n));
        if (n && v && v > best) {
          best = v;
          target = n;
        }
      }
    }
    const calm = Math.hypot(this.speed.x, this.speed.y) < 130;
    if (!target || target.key !== this.fuse.target) this.fuse = { target: target?.key ?? "", p: Math.min(this.fuse.p, 0), x: 0, y: 0 };
    if (!target) {
      this.fuse.p = 0;
      return;
    }
    const A = this.rectOf(lead);
    const B = this.rectOf(target);
    const c = this.toScreen((Math.max(A.l, B.l) + Math.min(A.r, B.r)) / 2, (Math.max(A.t, B.t) + Math.min(A.b, B.b)) / 2);
    this.fuse.x = c.x;
    this.fuse.y = c.y;
    this.fuse.p = clamp(this.fuse.p + (calm ? dt : -dt * 3) / (tune.links.hold / 1000), 0, 1);
    if (this.fuse.p >= 1) this.fused(lead, target.key, [...ids]);
  }

  private fused(lead: Node, target: string, ids: string[]) {
    this.press = null;
    this.dragged = null;
    this.liveLinks = null;
    this.fuse = { target: "", p: 0, x: 0, y: 0 };
    this.fingers.clear();
    session.set({ dragging: false, over: null });
    let own = ids;
    if (lead.role === "carry") {
      this.nodes.delete("carry");
      const id = store.place(lead.thing, lead.x.x, lead.y.x, lead.w.to);
      const n = { ...lead, key: id, owner: id, role: "object" as const, held: false };
      this.nodes.set(id, n);
      own = [id];
    }
    for (const k of own) {
      const n = this.nodes.get(k);
      if (!n) continue;
      n.held = false;
      n.lift.to = 0;
    }
    const t = store.object(target)!;
    const only = own.length === 1 ? store.object(own[0]) : undefined;
    const pair = only && (t.kind === "direction") !== (only.kind === "direction");
    if (pair) {
      // An image pressed onto a direction joins it.
      const dir = t.kind === "direction" ? t : only!;
      const img = t.kind === "direction" ? only! : t;
      store.absorb(dir.ref, img.id);
      session.set({ selection: [dir.id], dial: "blend" });
      requestAnimationFrame(() => this.reveal([dir.id]));
      buzz(18);
      this.onCombine?.(dir.id);
    } else this.combine([...own, target]);
  }

  // A held object at the edge of the screen moves the table.
  private edgePan(f: Finger, dt: number) {
    if (this.openness > 0.3) return;
    const m = 34;
    const s = 420 * dt;
    const dx = f.x < m ? s * (1 - f.x / m) : f.x > this.W - m ? -s * (1 - (this.W - f.x) / m) : 0;
    const dy = f.y < m + this.safeTop ? s * (1 - f.y / (m + this.safeTop)) : 0;
    if (dx || dy) this.pan(dx, dy);
  }

  private advance(dt: number): boolean {
    const s = session.state;
    const M = tune.motion;
    const feel = (f: Feel): Feel => (reduced ? STILL : f);
    let busy = false;
    const go = (sp: Spring, f: Feel, eps?: number) => {
      if (sp.step(dt, f, eps)) busy = true;
    };

    for (const n of [...this.nodes.values()]) {
      const f = feel(n.role === "object" || n.role === "carry" ? M.object : M.morph);
      if (!n.held) {
        go(n.x, f);
        go(n.y, f);
      }
      if (!(this.press?.kind === "pinch" && this.press.node?.key === n.key)) {
        go(n.w, f);
        go(n.rot, f, 0.0005);
      }
      go(n.alpha, { stiffness: 260, damping: 1 }, 0.004);
      go(n.lift, { stiffness: 420, damping: 0.8 }, 0.002);
      go(n.ring, { stiffness: 500, damping: 0.9 }, 0.004);
      go(n.dim, { stiffness: 160, damping: 1 }, 0.004);
      if (n.going && n.alpha.x < 0.02) {
        this.nodes.delete(n.key);
        if (n.live) this.specimens.drop(n.key);
      }
    }

    // Links.
    const wantLinks = this.liveLinks ?? store.table.links;
    const seen = new Set<string>();
    for (const [a, b] of wantLinks) {
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      seen.add(key);
      if (!this.links.has(key)) this.links.set(key, { a, b, s: new Spring(0) });
      this.links.get(key)!.s.to = 1;
    }
    for (const [key, l] of this.links) {
      if (!seen.has(key)) l.s.to = 0;
      go(l.s, { stiffness: l.s.to ? 260 : 700, damping: l.s.to ? 0.7 : 1 }, 0.004);
      if (l.s.to === 0 && l.s.x < 0.02) this.links.delete(key);
    }

    // Sheet and cameras.
    if (!this.sheetHeld) {
      const to = this.detent(s.sheet);
      if (this.sheet.to !== to) this.sheet.to = to;
      go(this.sheet, feel(M.sheet), 0.2);
    }
    const open = s.sheet !== "closed";
    if (open !== this.wasOpen) {
      this.wasOpen = open;
      if (open) {
        this.countAtOpen = store.table.objects.length;
        if (this.openness < 0.05) this.refitJump();
        else this.refit();
      } else if (s.kind === "tray" && store.table.objects.length !== this.countAtOpen && !this.press) this.frameAll();
    }
    // A closed picture goes back to its place, and so does the view.
    if (!s.focus && this.before) {
      if (this.press?.kind !== "pinch") this.aimCamera(this.camA, this.before);
      this.before = null;
    }
    const camFeel = this.coasting ? { stiffness: 26, damping: 1 } : feel(M.camera);
    for (const cam of [this.camA, this.camB]) {
      go(cam.x, camFeel, 0.05);
      go(cam.y, camFeel, 0.05);
      go(cam.z, camFeel, 0.0006);
    }
    const trayFeel = this.trayCoast ? { stiffness: s.pattern === "spiral" ? 34 : 22, damping: 1 } : feel(M.morph);
    go(this.trayA, trayFeel, 0.003);
    go(this.trayB, trayFeel, 0.05);
    go(this.squeeze, { stiffness: 380, damping: 0.75 }, 0.002);

    // Tray images.
    if (this.sheet.x > 1 && this.pattern && s.kind === "tray") {
      const v = this.view();
      const slot: Slot = { x: 0, y: 0, w: 0, alpha: 0, fade: 0, depth: 0 };
      this.things.forEach((t, i) => {
        const n = this.pool.get(t)!;
        if (n.wait > 0) {
          n.wait -= dt;
          busy = true;
        } else go(n.m, reduced ? STILL : { stiffness: M.morph.stiffness * 0.55, damping: 0.9 }, 0.001);
        this.pattern!.slot(i, v, slot);
        const m = n.m.x;
        if (n.m.to === 1 && Math.abs(1 - m) < 0.0005) Object.assign(n.now, slot);
        else {
          n.now.x = lerp(n.from.x, slot.x, m);
          n.now.y = lerp(n.from.y + this.sheetTop, slot.y, m);
          n.now.w = Math.max(0, lerp(n.from.w, slot.w, m));
          n.now.alpha = lerp(n.from.alpha, slot.alpha, clamp(m));
          n.now.fade = lerp(n.from.fade, slot.fade, clamp(m));
          n.now.depth = lerp(n.from.depth, slot.depth, clamp(m));
        }
      });
    }

    // The table takes a breath of colour from what is open.
    const about = s.focus ?? (s.selection.length === 1 && store.object(s.selection[0])?.kind === "direction" ? s.selection[0] : null);
    const o = about ? store.object(about) : undefined;
    let goal: [number, number, number] = [...GROUND];
    if (o) {
      const lab = o.kind === "image" ? store.lib.coloursOf(o.ref)?.mean : store.current(o.ref) && store.lib.reading(store.doc, store.current(o.ref)!).palette[0]?.lab;
      if (lab) {
        const amount = (s.focus ? 0.55 : 0.32) * tune.table.tint;
        const rgb = labToRgb([lerp(0.93, lab[0], 0.25), lab[1] * 0.8, lab[2] * 0.8]).map((c) => c / 255);
        goal = GROUND.map((g, i) => lerp(g, rgb[i], amount)) as [number, number, number];
      }
    }
    const k = 1 - Math.exp(-dt * 7);
    for (let i = 0; i < 3; i++) {
      const d = goal[i] - this.tint[i];
      if (Math.abs(d) > 0.0008) {
        this.tint[i] += d * k;
        busy = true;
      }
    }
    const playing = s.focus ? store.object(s.focus) : undefined;
    this.tex.play(playing?.kind === "image" ? playing.ref : null);
    return busy;
  }

  // ---- drawing -------------------------------------------------------------------

  private begin(clip: number, feather = 1) {
    const gl = this.gl;
    const u = this.sprite.u;
    this.sprite.use();
    gl.uniform2f(u("uRes"), this.canvas.width, this.canvas.height);
    gl.uniform2f(u("uClip"), clip, feather);
    gl.uniform1f(u("uDpr"), this.dpr);
    gl.uniform3f(u("uBg"), ...this.tint);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.tex.mini);
    gl.uniform1i(u("uMini"), 0);
    gl.uniform1i(u("uHi"), 1);
  }

  private draw() {
    const gl = this.gl;
    const d = this.dpr;
    const c = this.cam;
    const s = session.state;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);

    // Ground.
    this.ground.use();
    gl.uniform2f(this.ground.u("uRes"), this.canvas.width, this.canvas.height);
    gl.uniform3f(this.ground.u("uCam"), c.x, c.y, c.z * d);
    gl.uniform3f(this.ground.u("uBg"), ...this.tint);
    gl.uniform1f(this.ground.u("uPebbles"), s.use ? 0 : tune.table.pebbles * smoothstep(0.24, 0.6, c.z));
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.full);
    // Nothing to paint under the sheet.
    const covered = Math.max(0, this.sheet.x - 34);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, Math.round(covered * d), this.canvas.width, this.canvas.height);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.disable(gl.SCISSOR_TEST);
    gl.enable(gl.BLEND);

    this.drawHairlines(c);
    this.drawGoo(c);

    // Table.
    const list = [...this.nodes.values()].sort((a, b) => a.z - b.z);
    this.begin(-10);
    for (const n of list) if (!n.held) this.drawNode(n, c);
    this.batch.flush();

    // Sheet.
    if (this.sheet.x > 0.5) {
      const top = this.sheetTop;
      const h = this.H - top + 60;
      this.batch.add(this.W * 0.5 * d, (top + h / 2) * d, (this.W / 2) * d, (h / 2) * d, 0, 30 * d, 1, 1.2, -1, null, 0, 0, 0, [1, 1, 1, 1]);
      this.batch.flush();
      if (s.kind === "tray") this.drawTray(top);
    }

    this.begin(-10);
    for (const n of list) if (n.held) this.drawNode(n, c);
    this.batch.flush();
  }

  private drawNode(n: Node, c: { x: number; y: number; z: number }) {
    const d = this.dpr;
    const p = this.toScreen(n.x.x, n.y.x, c);
    const grow = 1 + (tune.motion.lift - 1) * n.lift.x;
    const squeeze = n.held && session.state.dragging ? this.squeeze.x : 1;
    const { hw, hh } = this.size(n);
    const k = c.z * grow * squeeze;
    const sw = hw * k;
    const sh = hh * k;
    if (p.x + sw < -60 || p.x - sw > this.W + 60 || p.y + sh < -60 || p.y - sh > this.H + 60) return;
    const tile = isVersion(n.thing);
    const small = Math.min(sw, sh);
    const radius = Math.min(small * (tile ? 0.24 : 0.2), tile ? 40 : 18 * Math.max(1, Math.min(1.6, c.z)));
    let hi: WebGLTexture | null = null;
    let mix = 0;
    let layer = -1;
    if (tile) {
      hi = n.live ? this.specimens.tile(n.key) : (this.specimens.still(n.thing)?.tex ?? null);
      mix = 1;
      layer = 0;
      if (!hi) return;
    } else {
      layer = this.tex.layer(n.thing);
      if (Math.max(sw, sh) * d > 62) {
        const large = this.tex.large(n.thing);
        if (large) {
          hi = large.tex;
          mix = large.mix;
        }
      }
    }
    const color: [number, number, number, number] = [0.88, 0.88, 0.88, 1];
    const shadow = 0.32 + n.lift.x * 0.95 + (tile ? 0.16 : 0);
    this.batch.add(p.x * d, p.y * d, sw * d, sh * d, n.rot.x, radius * d, n.alpha.x, shadow, layer, hi, mix, n.ring.x, n.dim.x, color);
  }

  // The model's own view: thin lines from the selected image to the images on
  // the table it finds alike. Links made by hand are the liquid surface.
  private drawHairlines(c: { x: number; y: number; z: number }) {
    const s = session.state;
    if (s.selection.length !== 1 || s.dragging || s.focus || s.buds) return;
    const o = store.object(s.selection[0]);
    if (!o || o.kind !== "image") return;
    const A = store.lib.material(store.doc, o.ref);
    const from = this.nodes.get(o.id);
    if (!A?.fused || !from) return;
    this.begin(-10);
    const d = this.dpr;
    for (const q of store.table.objects) {
      const n = this.nodes.get(q.id);
      if (q.id === o.id || !n) continue;
      const B = store.lib.material(store.doc, store.refOf(q))?.fused;
      if (!B) continue;
      let sim = 0;
      for (let i = 0; i < B.length; i++) sim += A.fused[i] * B[i];
      const strong = smoothstep(0.12, 0.5, sim);
      if (strong < 0.05) continue;
      const a = this.toScreen(from.x.x, from.y.x, c);
      const b = this.toScreen(n.x.x, n.y.x, c);
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      this.batch.add(((a.x + b.x) / 2) * d, ((a.y + b.y) / 2) * d, (len / 2) * d, (0.5 + strong * 0.9) * d, Math.atan2(b.y - a.y, b.x - a.x), d, from.ring.x * (0.2 + 0.6 * strong), 0, -1, null, 0, 0, 0, [0.13, 0.13, 0.13, 1]);
    }
    this.batch.flush();
  }

  private drawGoo(c: { x: number; y: number; z: number }) {
    if (this.links.size === 0) return;
    const d = this.dpr;
    // Connected groups.
    const group = new Map<string, string>();
    const root = (k: string): string => (group.get(k) === k || !group.has(k) ? k : root(group.get(k)!));
    for (const l of this.links.values()) {
      for (const k of [l.a, l.b]) if (!group.has(k)) group.set(k, k);
      group.set(root(l.a), root(l.b));
    }
    const sets = new Map<string, string[]>();
    for (const k of group.keys()) sets.set(root(k), [...(sets.get(root(k)) ?? []), k]);
    const g = this.goo;
    const gl = this.gl;
    g.use();
    gl.bindVertexArray(this.full);
    gl.uniform2f(g.u("uRes"), this.canvas.width, this.canvas.height);
    gl.uniform1f(g.u("uDpr"), d);
    gl.uniform1f(g.u("uSoft"), Math.max(4, tune.links.softness * c.z * d));
    gl.uniform3f(g.u("uHot"), 1, 0.22, 0.36);
    for (const keys of sets.values()) {
      const box: number[] = [];
      const turn: number[] = [];
      const neck: number[] = [];
      const neckR: number[] = [];
      let alpha = 0;
      for (const k of keys.slice(0, GOO_MAX)) {
        const n = this.nodes.get(k);
        if (!n) continue;
        const near = Math.max(0, ...[...this.links.values()].filter((l) => l.a === k || l.b === k).map((l) => l.s.x));
        const pad = 9 * near;
        const p = this.toScreen(n.x.x, n.y.x, c);
        const { hw, hh } = this.size(n);
        const grow = n.held ? this.squeeze.x : 1;
        box.push(p.x * d, p.y * d, (hw * grow + pad) * c.z * d, (hh * grow + pad) * c.z * d);
        turn.push(n.rot.x, 20 * c.z * d);
        alpha = Math.max(alpha, clamp(near * 1.4) * n.alpha.x * (1 - n.dim.x));
      }
      for (const l of this.links.values()) {
        const A = this.nodes.get(l.a);
        const B = this.nodes.get(l.b);
        if (!A || !B || !keys.includes(l.a) || neckR.length >= GOO_MAX) continue;
        const q = this.neck(this.rectOf(A), this.rectOf(B));
        const gap = Math.hypot(q.ax - q.bx, q.ay - q.by);
        const a = this.toScreen(q.ax, q.ay, c);
        const b = this.toScreen(q.bx, q.by, c);
        neck.push(a.x * d, a.y * d, b.x * d, b.y * d);
        neckR.push(Math.max(0, lerp(24, 3, clamp(gap / tune.links.stretch)) * l.s.x) * c.z * d);
      }
      if (box.length === 0) continue;
      const fill = (a: number[], n: number) => new Float32Array([...a, ...new Array(Math.max(0, n - a.length)).fill(0)]);
      gl.uniform1i(g.u("uBoxes"), box.length / 4);
      gl.uniform4fv(g.u("uBox[0]"), fill(box, GOO_MAX * 4));
      gl.uniform2fv(g.u("uTurn[0]"), fill(turn, GOO_MAX * 2));
      gl.uniform1i(g.u("uNecks"), neckR.length);
      gl.uniform4fv(g.u("uNeck[0]"), fill(neck, GOO_MAX * 4));
      gl.uniform1fv(g.u("uNeckR[0]"), fill(neckR, GOO_MAX));
      gl.uniform1f(g.u("uAlpha"), alpha);
      gl.uniform1f(g.u("uHeat"), keys.includes(this.fuse.target) ? this.fuse.p : 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    gl.bindVertexArray(null);
  }

  private drawTray(top: number) {
    const d = this.dpr;
    const s = session.state;
    this.begin((top + HEADER - 8) * d, 14 * d);
    const placed = new Set(store.table.objects.filter((o) => o.kind === "image").map((o) => o.ref));
    const held = this.nodes.get("carry")?.thing;
    const white = this.tint;
    this.tint = [1, 1, 1];
    this.gl.uniform3f(this.sprite.u("uBg"), 1, 1, 1);
    const list = this.things.map((t, i) => ({ n: this.pool.get(t)!, i })).filter(({ n }) => n.now.alpha > 0.01 && n.now.w > 1);
    list.sort((a, b) => a.n.now.depth - b.n.now.depth);
    const large = new Set(list.filter(({ n }) => n.now.w * d > 150 && n.now.y > top - 100 && n.now.y < this.H + 100).sort((a, b) => b.n.now.w - a.n.now.w).slice(0, 26).map(({ i }) => i));
    for (const { n, i } of list) {
      const hw = n.now.w / 2;
      const hh = hw / this.aspects[i];
      if (n.now.y + hh < top || n.now.y - hh > this.H || n.now.x + hw < 0 || n.now.x - hw > this.W) continue;
      if (n.thing === held) continue;
      const version = isVersion(n.thing);
      let hi: WebGLTexture | null = null;
      let mix = 0;
      if (version) {
        hi = this.specimens.still(n.thing)?.tex ?? null;
        mix = 1;
      } else if (large.has(i)) {
        const q = this.tex.large(n.thing);
        if (q) {
          hi = q.tex;
          mix = q.mix;
        }
      }
      const layer = version ? 0 : this.tex.layer(n.thing);
      const radius = Math.min(14, Math.min(hw, hh) * (version ? 0.44 : 0.3));
      const out = placed.has(n.thing) && n.thing !== s.near ? 0.78 : n.now.fade;
      this.batch.add(n.now.x * d, n.now.y * d, hw * d, hh * d, 0, radius * d, n.now.alpha, 0, layer, hi, mix, 0, out, [0.93, 0.93, 0.93, 1]);
    }
    this.batch.flush();
    this.tint = white;
  }

  // ---- elements that follow the stage ----------------------------------------------

  private place() {
    const c = this.cam;
    const h = this.hooks;
    if (h.sheet) {
      h.sheet.style.transform = `translate3d(0, ${this.sheetTop}px, 0)`;
      h.sheet.style.visibility = this.sheet.x > 1 ? "visible" : "hidden";
    }
    if (h.fuse) {
      const p = this.fuse.p;
      h.fuse.style.opacity = p > 0.02 ? "1" : "0";
      h.fuse.style.transform = `translate3d(${this.fuse.x}px, ${this.fuse.y}px, 0) scale(${0.8 + 0.3 * p})`;
      h.fuse.style.setProperty("--p", String(p));
    }
    if (h.lasso) {
      const path = this.press?.kind === "empty" ? this.press.lasso : null;
      h.lasso.setAttribute("d", path && path.length > 1 ? "M" + path.map((q) => this.toScreen(q.x, q.y, c)).map((q) => `${q.x.toFixed(1)} ${q.y.toFixed(1)}`).join("L") : "");
    }
    const v = this.view();
    const taken: Rect[] = [];
    const labels: { el: HTMLElement; x: number; y: number; near: number; key: string }[] = [];
    const words: { el: HTMLElement; w: number; x: number; y: number }[] = [];
    for (const [key, el] of this.marks) {
      if (key[0] === "c") {
        const cl = store.lib.clusters[Number(key.slice(1))];
        const p = cloudPoint(cl.pos, v);
        labels.push({ el, x: p.x, y: p.y, near: p.near, key });
        continue;
      }
      if (key[0] === "w") {
        // A taste word: data attributes hold its place in the field.
        const a = Number(el.dataset.angle);
        const r = Number(el.dataset.radius) * Math.min(v.w * 0.46, v.h * 0.5) * v.z;
        let w = this.markSize.get(key);
        if (w === undefined) this.markSize.set(key, (w = el.offsetWidth));
        const x = v.w / 2 - v.a + Math.cos(a) * r;
        words.push({ el, w, x: clamp(x, w / 2 + 10, v.w - w / 2 - 10), y: v.top + v.h * 0.48 - v.b + Math.sin(a) * r * tall(v) });
        continue;
      }
      const n = this.nodes.get(key);
      if (!n) {
        el.style.opacity = "0";
        continue;
      }
      const p = this.toScreen(n.x.x, n.y.x, c);
      const { hw, hh } = this.size(n);
      const w = hw * 2 * c.z;
      el.style.transform = `translate3d(${p.x}px, ${p.y + hh * c.z + 9}px, 0) translateX(-50%)`;
      el.style.opacity = String(n.alpha.x * (1 - n.dim.x) * smoothstep(54, 92, w) * (1 - n.lift.x * 0.7) * (p.y + hh * c.z + 30 > this.sheetTop && this.sheet.x > 4 ? 0 : 1));
    }
    // Words never lie on each other: overlapping ones move apart vertically.
    for (let k = 0; k < 8; k++) {
      for (let i = 0; i < words.length; i++) {
        for (let j = i + 1; j < words.length; j++) {
          const A = words[i];
          const B = words[j];
          const dy = B.y - A.y;
          if (Math.abs(A.x - B.x) > (A.w + B.w) / 2 + 6 || Math.abs(dy) > 38) continue;
          const push = ((38 - Math.abs(dy)) / 2) * (dy < 0 ? -1 : 1);
          A.y -= push;
          B.y += push;
        }
      }
    }
    for (const q of words) {
      q.el.style.transform = `translate3d(${q.x}px, ${q.y}px, 0) translate(-50%, -50%)`;
      q.el.style.opacity = String(smoothstep(0.3, 0.9, this.openness));
    }
    labels.sort((a, b) => b.near - a.near);
    for (const l of labels) {
      let w = this.markSize.get(l.key);
      if (w === undefined) this.markSize.set(l.key, (w = l.el.offsetWidth));
      const r = { l: l.x - w / 2 - 4, r: l.x + w / 2 + 4, t: l.y - 11, b: l.y + 11 };
      const free = l.near > 0.42 && r.t > v.top && !taken.some((q) => q.l < r.r && q.r > r.l && q.t < r.b && q.b > r.t);
      if (free) taken.push(r);
      l.el.style.transform = `translate3d(${l.x}px, ${l.y}px, 0) translate(-50%, -50%)`;
      l.el.style.opacity = free ? String(smoothstep(0.42, 0.7, l.near) * this.openness) : "0";
    }
  }

  // For tests and for assistive buttons: where an object is on the screen.
  screenRect(id: string): { x: number; y: number; w: number; h: number } | null {
    const n = this.nodes.get(id);
    if (!n) return null;
    const p = this.toScreen(n.x.x, n.y.x);
    const { hw, hh } = this.size(n);
    return { x: p.x, y: p.y, w: hw * 2 * this.cam.z, h: hh * 2 * this.cam.z };
  }

  trayRect(thing: string): Slot | null {
    return this.pool.get(thing)?.now ?? null;
  }
  get keys() {
    return [...this.nodes.keys()];
  }
}
