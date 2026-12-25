// Runs the two ways of playing that are drawn on the stage's canvas. The stage
// hands over its fingers and frames while one of them is open.

import type { GL } from "../engine/gl";
import type { Textures } from "../engine/textures";
import { session } from "../session";
import { Field } from "./field";
import { Painter, type RGB } from "./paint";
import { play } from "./state";
import { Wall } from "./wall";

const BG: RGB = [0.949, 0.949, 0.945];

export class Player {
  field = new Field();
  wall = new Wall();
  private paint: Painter;
  private moved = 0;
  private mode: string | null = null;

  constructor(gl: GL, tex: Textures, private wake: () => void) {
    this.paint = new Painter(gl, tex);
    play.subscribe(wake);
  }
  restore() {
    this.paint.setup();
  }

  get on() {
    const m = session.state.play;
    return m === "field" || m === "detail" ? m : null;
  }
  // The table is out of sight in every mode.
  get covers() {
    return session.state.play !== null;
  }

  private cur() {
    return this.on === "field" ? this.field : this.wall;
  }

  down(x: number, y: number) {
    this.moved = performance.now();
    this.cur().down(x, y);
    this.wake();
  }
  move(x: number, y: number) {
    const now = performance.now();
    const dt = (now - this.moved) / 1000;
    this.moved = now;
    if (this.on === "field") this.field.move(x, y);
    else this.wall.move(x, y, dt);
    this.wake();
  }
  up(x: number, y: number, quick: boolean) {
    if (this.on === "field") this.field.up(quick);
    else {
      if (performance.now() - this.moved > 90) this.wall.move(x, y, 1);
      this.wall.up(x, y);
    }
    this.wake();
  }
  cancel() {
    this.cur().cancel();
    this.wake();
  }
  hover(x: number, y: number): boolean {
    if (this.on === "field") return !!this.field.hit(x, y);
    this.wall.hover(x, y);
    this.wake();
    return !!this.wall.looking;
  }
  leave() {
    this.wall.leave();
    this.wake();
  }
  wheel(dy: number) {
    if (this.on === "detail") this.wall.wheel(dy);
    this.wake();
  }

  step(dt: number, W: number, H: number, top: number, bottom: number): boolean {
    const m = this.on;
    if (m !== this.mode) {
      this.mode = m;
      if (m === "detail") void this.wall.load(this.wake);
    }
    if (!m) return false;
    const pad = W < 600 ? 8 : 20;
    if (m === "field") {
      this.field.resize({ x: pad, y: top, w: W - pad * 2, h: Math.max(120, H - top - bottom) });
      return this.field.step(dt, play.snapshot());
    }
    this.wall.resize({ x: pad, y: top, w: W - pad * 2, h: Math.max(120, H - top - bottom) });
    return this.wall.step(dt, play.snapshot());
  }

  draw(w: number, h: number, dpr: number, H: number) {
    const dark = this.on === "detail" ? this.wall.dark.x : 0;
    this.paint.begin(w, h, dpr, BG, dark);
    if (this.on === "field") this.field.draw(this.paint);
    else if (this.on === "detail") this.wall.draw(this.paint, H);
    this.paint.flush();
  }
}
