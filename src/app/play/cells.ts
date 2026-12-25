// A living mosaic: a power diagram whose cells reach the areas they are asked
// for. Each step cuts the plane once, then moves every site toward the middle
// of its cell and corrects its weight by how far its area is off. A few steps
// a second would settle it; one step a frame makes it flow.

export interface Site {
  key: number;
  x: number;
  y: number;
  w: number; // weight: the squared reach of the site
  want: number; // area asked for, in px²
  area: number;
  cx: number; // middle of the cell
  cy: number;
  poly: number[]; // x, y, …
  slope: number; // how fast the area grows with the weight
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const site = (key: number, x: number, y: number, want = 0): Site => ({ key, x, y, w: 0, want, area: 0, cx: x, cy: y, poly: [], slope: 1 });

let P: number[] = []; // x, y, neighbour behind the edge that starts here
let R: number[] = [];

export function cut(sites: Site[], box: Box) {
  const n = sites.length;
  for (let i = 0; i < n; i++) {
    const a = sites[i];
    P.length = 0;
    P.push(box.x, box.y, -1, box.x + box.w, box.y, -1, box.x + box.w, box.y + box.h, -1, box.x, box.y + box.h, -1);
    for (let j = 0; j < n && P.length; j++) {
      if (j === i) continue;
      const b = sites[j];
      // Closer to a than to b: nx·x + ny·y ≤ c
      const nx = b.x - a.x;
      const ny = b.y - a.y;
      const c = (b.x * b.x + b.y * b.y - b.w - a.x * a.x - a.y * a.y + a.w) / 2;
      let out = false;
      for (let k = 0; k < P.length; k += 3) {
        if (nx * P[k] + ny * P[k + 1] > c) {
          out = true;
          break;
        }
      }
      if (!out) continue;
      R.length = 0;
      for (let k = 0; k < P.length; k += 3) {
        const m = (k + 3) % P.length;
        const dk = nx * P[k] + ny * P[k + 1] - c;
        const dm = nx * P[m] + ny * P[m + 1] - c;
        if (dk <= 0) R.push(P[k], P[k + 1], P[k + 2]);
        if (dk <= 0 !== dm <= 0) {
          const t = dk / (dk - dm);
          // Leaving: the new edge lies on b. Entering: the old edge goes on.
          R.push(P[k] + (P[m] - P[k]) * t, P[k + 1] + (P[m + 1] - P[k + 1]) * t, dk <= 0 ? j : P[k + 2]);
        }
      }
      [P, R] = [R, P];
    }
    let area = 0;
    let cx = 0;
    let cy = 0;
    let slope = 0;
    a.poly.length = 0;
    for (let k = 0; k < P.length; k += 3) {
      const m = (k + 3) % P.length;
      const s = P[k] * P[m + 1] - P[m] * P[k + 1];
      area += s / 2;
      cx += (s * (P[k] + P[m])) / 6;
      cy += (s * (P[k + 1] + P[m + 1])) / 6;
      a.poly.push(P[k], P[k + 1]);
      if (P[k + 2] >= 0) {
        const b = sites[P[k + 2]];
        slope += Math.hypot(P[m] - P[k], P[m + 1] - P[k + 1]) / (2 * Math.max(4, Math.hypot(b.x - a.x, b.y - a.y)));
      }
    }
    a.area = area > 1 ? area : 0;
    a.cx = a.area ? cx / area : a.x;
    a.cy = a.area ? cy / area : a.y;
    a.slope = slope;
  }
}

// One step toward the asked areas. `flow` 0..1: how far sites follow the middle
// of their cells. Returns the largest error as a share of the asked area.
export function relax(sites: Site[], box: Box, flow = 0.35, gain = 0.5): number {
  cut(sites, box);
  let off = 0;
  let mean = 0;
  for (const s of sites) {
    if (s.area > 0) {
      s.x += (s.cx - s.x) * flow;
      s.y += (s.cy - s.y) * flow;
      const step = (gain * (s.want - s.area)) / Math.max(0.35, s.slope);
      const cap = Math.max(60, s.want, s.area) * 0.35;
      s.w += Math.max(-cap, Math.min(cap, step));
    } else if (s.want > 0) {
      // Swallowed by its neighbours: give it just enough to show again.
      let least = Infinity;
      for (const o of sites) if (o !== s) least = Math.min(least, (o.x - s.x) ** 2 + (o.y - s.y) ** 2 - o.w);
      if (least < Infinity) s.w = -least + Math.min(260, s.want * 0.2);
    }
    s.x = Math.max(box.x + 1, Math.min(box.x + box.w - 1, s.x));
    s.y = Math.max(box.y + 1, Math.min(box.y + box.h - 1, s.y));
    mean += s.w / sites.length;
    if (s.want > 40) off = Math.max(off, Math.abs(s.want - s.area) / s.want);
  }
  for (const s of sites) s.w -= mean;
  return off;
}

// A polygon moved inward by `gap`, its corners rounded. For drawing.
export function soften(poly: number[], gap: number, radius: number, out: number[]): number[] {
  out.length = 0;
  const n = poly.length / 2;
  if (n < 3) return out;
  // Drop points that lie on top of each other: short edges make bad corners.
  const q: number[] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    if (Math.hypot(poly[j * 2] - poly[i * 2], poly[j * 2 + 1] - poly[i * 2 + 1]) > 0.6) q.push(poly[i * 2], poly[i * 2 + 1]);
  }
  const m = q.length / 2;
  if (m < 3) return out;
  // Every edge moves in; new corners are where neighbours meet. An edge that
  // would turn around is left out.
  let edges: { x: number; y: number; dx: number; dy: number }[] = [];
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m;
    const dx = q[j * 2] - q[i * 2];
    const dy = q[j * 2 + 1] - q[i * 2 + 1];
    const l = Math.hypot(dx, dy);
    edges.push({ x: q[i * 2] - (dy / l) * gap, y: q[i * 2 + 1] + (dx / l) * gap, dx: dx / l, dy: dy / l });
  }
  const meet = (a: (typeof edges)[number], b: (typeof edges)[number]) => {
    const d = a.dx * b.dy - a.dy * b.dx;
    if (Math.abs(d) < 1e-5) return [b.x, b.y];
    const t = ((b.x - a.x) * b.dy - (b.y - a.y) * b.dx) / d;
    return [a.x + a.dx * t, a.y + a.dy * t];
  };
  let pts: number[][] = [];
  for (let guard = 0; guard < 12 && edges.length >= 3; guard++) {
    pts = edges.map((e, i) => meet(edges[(i + edges.length - 1) % edges.length], e));
    const bad = edges.findIndex((e, i) => {
      const a = pts[i];
      const b = pts[(i + 1) % edges.length];
      return (b[0] - a[0]) * e.dx + (b[1] - a[1]) * e.dy <= 0;
    });
    if (bad < 0) break;
    edges = edges.filter((_, i) => i !== bad);
  }
  if (edges.length < 3) return out;
  const k = pts.length;
  for (let i = 0; i < k; i++) {
    const a = pts[(i + k - 1) % k];
    const b = pts[i];
    const c = pts[(i + 1) % k];
    const ba = Math.hypot(a[0] - b[0], a[1] - b[1]);
    const bc = Math.hypot(c[0] - b[0], c[1] - b[1]);
    // The same cut on both sides of a corner, at most half of the shorter edge.
    const d = Math.min(radius, ba * 0.5, bc * 0.5);
    const p = [b[0] + ((a[0] - b[0]) / (ba || 1)) * d, b[1] + ((a[1] - b[1]) / (ba || 1)) * d];
    const r = [b[0] + ((c[0] - b[0]) / (bc || 1)) * d, b[1] + ((c[1] - b[1]) / (bc || 1)) * d];
    for (let s = 0; s <= 5; s++) {
      const t = s / 5;
      const u = 1 - t;
      out.push(u * u * p[0] + 2 * u * t * b[0] + t * t * r[0], u * u * p[1] + 2 * u * t * b[1] + t * t * r[1]);
    }
  }
  return out;
}

export function inside(poly: number[], x: number, y: number): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    if (poly[i + 1] > y !== poly[j + 1] > y && x < ((poly[j] - poly[i]) * (y - poly[i + 1])) / (poly[j + 1] - poly[i + 1]) + poly[i]) c = !c;
  }
  return c;
}
