// Play mode (#413): what a person walking through the model bumps into. Triangles in a flat grid, so a step asks
// only the few cells round the feet and a Map region with hundreds of thousands of triangles stays smooth.
//
// The push-out maths (a circle pushed along the nearest edge of what it overlaps, a few passes) is from Openworld's
// src/core/collide.ts (Jason's own project, ~/Documents/Companies/openworld), changed from building footprints to the
// model's triangles, and from "x east, y north" to the model's Z-up axes.
//
// Everything is in meters, Z up. A triangle is a floor or a ceiling when it is mostly flat (either side up: models
// are not always drawn with faces turned the right way), and a wall when it is steep.

/** eye above the feet */
export const EYE = 1.7;
/** the body's height, feet to the top of the head */
export const HEIGHT = 1.8;
/** the circle round the feet that walls push out */
export const RADIUS = 0.35;
/** the tallest step or lip a walk climbs without jumping; stairs and ramps are made of these */
export const STEP = 0.45;
/** flatter than this (|normal.z|) counts as a floor or a ceiling, steeper as a wall: 0.7 is about 45 degrees */
export const FLAT = 0.7;

export class PlayWorld {
  /** corners, 9 numbers a triangle */
  readonly tris: Float32Array;
  readonly count: number;
  /** a triangle that never blocks or holds you up (a spawn point, a trigger volume) */
  private skip: Uint8Array;
  private nz: Float32Array;
  private zmin: Float32Array;
  private zmax: Float32Array;
  private cell = 1;
  private ox = 0;
  private oy = 0;
  private cols = 1;
  private rows = 1;
  private grid = new Map<number, number[]>();
  /** triangles too wide for the grid (a ground plane): always asked */
  private big: number[] = [];
  private seen: Uint32Array;
  private stamp = 0;
  /** how many triangles the last query looked at (the tests check that culling works) */
  looked = 0;

  constructor(positions: ArrayLike<number>, ignore?: ArrayLike<number> | null) {
    this.count = Math.floor(positions.length / 9);
    this.tris = positions instanceof Float32Array ? positions : Float32Array.from(positions);
    const n = this.count;
    this.skip = new Uint8Array(n);
    this.nz = new Float32Array(n);
    this.zmin = new Float32Array(n);
    this.zmax = new Float32Array(n);
    this.seen = new Uint32Array(n);
    const P = this.tris;
    let lx = Infinity, ly = Infinity, hx = -Infinity, hy = -Infinity;
    for (let i = 0; i < n; i++) {
      const o = i * 9;
      const ux = P[o + 3] - P[o], uy = P[o + 4] - P[o + 1], uz = P[o + 5] - P[o + 2];
      const vx = P[o + 6] - P[o], vy = P[o + 7] - P[o + 1], vz = P[o + 8] - P[o + 2];
      const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
      const l = Math.hypot(cx, cy, cz);
      this.nz[i] = l > 1e-12 ? cz / l : 0;
      this.zmin[i] = Math.min(P[o + 2], P[o + 5], P[o + 8]);
      this.zmax[i] = Math.max(P[o + 2], P[o + 5], P[o + 8]);
      // a sliver with no area holds nothing; a marker's triangles are not solid
      this.skip[i] = l <= 1e-12 || (ignore && ignore[i]) ? 1 : 0;
      if (this.skip[i]) continue;
      for (let k = 0; k < 3; k++) {
        const x = P[o + k * 3], y = P[o + k * 3 + 1];
        if (x < lx) lx = x;
        if (x > hx) hx = x;
        if (y < ly) ly = y;
        if (y > hy) hy = y;
      }
    }
    if (!isFinite(lx)) return;
    // about 256 cells across the model, never finer than a meter nor coarser than 25
    this.cell = Math.max(1, Math.min(25, Math.max(hx - lx, hy - ly) / 256));
    this.ox = lx;
    this.oy = ly;
    this.cols = Math.floor((hx - lx) / this.cell) + 1;
    this.rows = Math.floor((hy - ly) / this.cell) + 1;
    for (let i = 0; i < n; i++) {
      if (this.skip[i]) continue;
      const o = i * 9;
      const x0 = Math.min(P[o], P[o + 3], P[o + 6]), x1 = Math.max(P[o], P[o + 3], P[o + 6]);
      const y0 = Math.min(P[o + 1], P[o + 4], P[o + 7]), y1 = Math.max(P[o + 1], P[o + 4], P[o + 7]);
      const i0 = this.ci(x0), i1 = this.ci(x1), j0 = this.cj(y0), j1 = this.cj(y1);
      if ((i1 - i0 + 1) * (j1 - j0 + 1) > 64) {
        this.big.push(i);
        continue;
      }
      for (let a = i0; a <= i1; a++)
        for (let b = j0; b <= j1; b++) {
          const key = b * this.cols + a;
          const l = this.grid.get(key);
          if (l) l.push(i);
          else this.grid.set(key, [i]);
        }
    }
  }

  private ci(x: number) {
    return Math.max(0, Math.min(this.cols - 1, Math.floor((x - this.ox) / this.cell)));
  }
  private cj(y: number) {
    return Math.max(0, Math.min(this.rows - 1, Math.floor((y - this.oy) / this.cell)));
  }

  /** every triangle that might touch the square round (x, y), once each */
  private near(x: number, y: number, r: number, fn: (i: number) => void) {
    this.stamp++;
    this.looked = 0;
    const visit = (i: number) => {
      if (this.seen[i] === this.stamp) return;
      this.seen[i] = this.stamp;
      this.looked++;
      fn(i);
    };
    for (const i of this.big) visit(i);
    if (x + r < this.ox || y + r < this.oy || x - r > this.ox + this.cols * this.cell || y - r > this.oy + this.rows * this.cell) return;
    const a0 = this.ci(x - r), a1 = this.ci(x + r), b0 = this.cj(y - r), b1 = this.cj(y + r);
    for (let b = b0; b <= b1; b++)
      for (let a = a0; a <= a1; a++) {
        const l = this.grid.get(b * this.cols + a);
        if (l) for (const i of l) visit(i);
      }
  }

  /** the height of triangle `i` over (x, y), or NaN when the point is not under it */
  private zAt(i: number, x: number, y: number): number {
    const P = this.tris, o = i * 9;
    const x0 = P[o], y0 = P[o + 1], x1 = P[o + 3], y1 = P[o + 4], x2 = P[o + 6], y2 = P[o + 7];
    const d = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2);
    if (Math.abs(d) < 1e-12) return NaN;
    const a = ((y1 - y2) * (x - x2) + (x2 - x1) * (y - y2)) / d;
    const b = ((y2 - y0) * (x - x2) + (x0 - x2) * (y - y2)) / d;
    const c = 1 - a - b;
    const e = -1e-6;
    if (a < e || b < e || c < e) return NaN;
    return a * P[o + 2] + b * P[o + 5] + c * P[o + 8];
  }

  /** the highest floor at (x, y) that is no higher than `top`, or -Infinity */
  floorAt(x: number, y: number, top: number): number {
    let best = -Infinity;
    this.near(x, y, 0, (i) => {
      if (Math.abs(this.nz[i]) < FLAT || this.zmin[i] > top) return;
      const z = this.zAt(i, x, y);
      if (z <= top && z > best) best = z;
    });
    return best;
  }

  /** the lowest flat thing over a floor at (x, y), where a head would meet it, or Infinity */
  ceilingAbove(x: number, y: number, floor: number): number {
    let best = Infinity;
    this.near(x, y, 0, (i) => {
      if (Math.abs(this.nz[i]) < FLAT || this.zmax[i] <= floor + 0.02) return;
      const z = this.zAt(i, x, y);
      if (z > floor + 0.02 && z < best) best = z;
    });
    return best;
  }

  /**
   * Push (x, y) out of every wall a body standing with its feet at `feet` would hit: what is steeper than FLAT and
   * reaches into the band between a step's height and the top of the head, and anything flat that sits wholly in that
   * band (a table top). Returns the new point.
   */
  pushOut(x: number, y: number, feet: number, r = RADIUS): [number, number] {
    const lo = feet + STEP, hi = feet + HEIGHT - 0.05;
    for (let pass = 0; pass < 3; pass++) {
      let moved = false;
      this.near(x, y, r + 0.05, (i) => {
        if (this.zmax[i] <= lo || this.zmin[i] >= hi) return;
        // the floor of the next storey is flat and above the band: it never pushes
        if (Math.abs(this.nz[i]) >= FLAT && (this.zmin[i] < lo || this.zmax[i] > hi)) return;
        const P = this.tris, o = i * 9;
        // the triangle seen from above: is the point in it, and where is the nearest point of its edges
        let inside = false, best = Infinity, qx = 0, qy = 0;
        for (let k = 0, j = 2; k < 3; j = k++) {
          const xi = P[o + k * 3], yi = P[o + k * 3 + 1], xj = P[o + j * 3], yj = P[o + j * 3 + 1];
          if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
          const dx = xj - xi, dy = yj - yi, l2 = dx * dx + dy * dy;
          const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - xi) * dx + (y - yi) * dy) / l2)) : 0;
          const px = xi + t * dx, py = yi + t * dy;
          const d = Math.hypot(x - px, y - py);
          if (d < best) {
            best = d;
            qx = px;
            qy = py;
          }
        }
        if (inside) {
          const d = Math.hypot(qx - x, qy - y) || 1;
          x = qx + ((qx - x) / d) * (r + 0.01);
          y = qy + ((qy - y) / d) * (r + 0.01);
          moved = true;
        } else if (best < r) {
          const d = best || 1;
          x = qx + ((x - qx) / d) * (r + 0.01);
          y = qy + ((y - qy) / d) * (r + 0.01);
          moved = true;
        }
      });
      if (!moved) break;
    }
    return [x, y];
  }
}
