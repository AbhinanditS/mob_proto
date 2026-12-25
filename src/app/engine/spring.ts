// A damped spring stepped with its exact solution. A new target can be set at
// any moment: position and velocity carry over, so every movement can be
// interrupted and sent somewhere else without a jump.

export interface Feel {
  stiffness: number;
  damping: number; // damping ratio: 1 = no overshoot
}

export class Spring {
  x: number;
  v = 0;
  to: number;

  constructor(x: number) {
    this.x = x;
    this.to = x;
  }

  jump(x: number) {
    this.x = x;
    this.to = x;
    this.v = 0;
  }

  // Follow a finger exactly, but keep the velocity for the release.
  track(x: number, dt: number) {
    if (dt > 0) this.v = this.v * 0.6 + ((x - this.x) / dt) * 0.4;
    this.x = x;
    this.to = x;
  }

  step(dt: number, feel: Feel, eps = 0.01): boolean {
    const d = this.x - this.to;
    if (Math.abs(d) < eps && Math.abs(this.v) < eps * 10) {
      this.x = this.to;
      this.v = 0;
      return false;
    }
    const w = Math.sqrt(feel.stiffness);
    const z = feel.damping;
    if (z < 0.999) {
      const wd = w * Math.sqrt(1 - z * z);
      const e = Math.exp(-z * w * dt);
      const c = Math.cos(wd * dt);
      const s = Math.sin(wd * dt);
      const v = this.v;
      this.x = this.to + e * (d * c + ((v + z * w * d) / wd) * s);
      this.v = e * (v * c - ((v * z * w + d * w * w) / wd) * s);
    } else {
      const e = Math.exp(-w * dt);
      const b = this.v + w * d;
      this.x = this.to + (d + b * dt) * e;
      this.v = (this.v - b * w * dt) * e;
    }
    return true;
  }
}

// Where a thrown object would come to rest (iOS scroll deceleration).
export const project = (v: number, rate = 0.99) => ((v / 1000) * rate) / (1 - rate);

// Resistance past an edge.
export const rubber = (over: number, size: number, c = 0.55) => (over * size * c) / (size + c * Math.abs(over));
