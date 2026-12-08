// Terrain builder's plans (core/plugins/terrain-builder): every shape stays inside its size and height, the same seed gives the
// same terrain, blocks are whole cells, water and the heightmap path work, and the backdrop ring rings the model.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const src = fs.readFileSync(path.resolve(__dirname, "../../core/plugins/terrain-builder/main.js"), "utf8");
// the plugin's plain working-out functions, without the plugin API
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { planTerrain, planBackdrop, SHAPES } = new Function("sketchcraft", `${src}\nreturn { planTerrain, planBackdrop, SHAPES };`)({ command: () => {} }) as any;

type Pt = [number, number, number];
const base = { seed: 3, size: 50, height: 10, cells: 32, style: "Smooth", water: false, waterLevel: 0.25 };
const all = (bands: Record<string, Pt[][]>) => Object.values(bands).flat();

describe("planTerrain", () => {
  const shapes = (SHAPES as string[]).filter((s) => !s.startsWith("From"));
  it.each(shapes)("%s stays inside its size and height", (shape) => {
    const p = planTerrain({ ...base, shape });
    expect(p.faces).toBe(32 * 32 * 2);
    for (const f of all(p.bands)) for (const [x, y, z] of f) {
      expect(Math.abs(x)).toBeLessThanOrEqual(25 + 1e-9);
      expect(Math.abs(y)).toBeLessThanOrEqual(25 + 1e-9);
      expect(z).toBeGreaterThanOrEqual(-1e-9);
      expect(z).toBeLessThanOrEqual(10 + 1e-9);
    }
  });
  it("faces up: every triangle's front is its top", () => {
    for (const shape of shapes) for (const [a, b, c] of all(planTerrain({ ...base, shape }).bands) as Pt[][]) {
      const u = [b[0] - a[0], b[1] - a[1]], v = [c[0] - a[0], c[1] - a[1]];
      expect(u[0] * v[1] - u[1] * v[0], shape).toBeGreaterThan(0);
    }
  });
  it("gives the same terrain for the same seed, and another for another", () => {
    const a = planTerrain({ ...base, shape: "Mountains" }), b = planTerrain({ ...base, shape: "Mountains" });
    const c = planTerrain({ ...base, shape: "Mountains", seed: 4 });
    expect(Array.from(a.heights)).toEqual(Array.from(b.heights));
    expect(Array.from(a.heights)).not.toEqual(Array.from(c.heights));
  });
  it("has some relief: not flat", () => {
    for (const shape of shapes) {
      const h = Array.from(planTerrain({ ...base, shape }).heights as Float64Array);
      expect(Math.max(...h) - Math.min(...h), shape).toBeGreaterThan(2);
    }
  });
  it("sits on the point given", () => {
    const p = planTerrain({ ...base, shape: "Rolling hills", at: [100, -40, 5] });
    const xs = all(p.bands).flat().map((q: Pt) => q[0]), zs = all(p.bands).flat().map((q: Pt) => q[2]);
    expect(Math.min(...xs)).toBeCloseTo(75);
    expect(Math.max(...xs)).toBeCloseTo(125);
    expect(Math.min(...zs)).toBeGreaterThanOrEqual(5 - 1e-9);
  });
  it("adds a water sheet at the level asked, and sand at its shore", () => {
    const p = planTerrain({ ...base, shape: "Island", water: true, waterLevel: 0.3 });
    expect(p.water).toHaveLength(1);
    for (const [, , z] of p.water[0]) expect(z).toBeCloseTo(3);
    expect(p.bands.sand.length).toBeGreaterThan(0);
  });
  it("builds blocks: flat tops a cell square, and walls that go straight up", () => {
    const p = planTerrain({ ...base, shape: "Plateau", style: "Blocks" });
    const step = 50 / 32;
    for (const q of all(p.bands)) {
      expect(q).toHaveLength(4);
      const zs = q.map((v: Pt) => v[2]);
      const flat = Math.max(...zs) - Math.min(...zs) < 1e-9;
      if (flat) {
        // a top: a whole cell, at a whole number of cells high
        expect(Math.abs(q[1][0] - q[0][0]) + Math.abs(q[1][1] - q[0][1])).toBeCloseTo(step);
        expect((zs[0] / step) % 1).toBeCloseTo(0);
      } else {
        // a side: two corners above two others
        expect(q[0][0] === q[3][0] && q[0][1] === q[3][1]).toBe(true);
      }
    }
  });
  it("follows a heightmap: white is high, black is low, the top row the far edge", () => {
    // 2 x 2: top row white, bottom row black
    const heightmap = { width: 2, height: 2, heights: [1, 1, 0, 0] };
    const p = planTerrain({ ...base, shape: "From a heightmap picture", heightmap, cells: 4 });
    const h = p.heights as Float64Array, n = 5;
    expect(h[0]).toBeCloseTo(0); // near edge (y = -size/2): the picture's bottom
    expect(h[4 * n]).toBeCloseTo(10); // far edge: the top
  });
});

describe("planBackdrop", () => {
  it("rings the middle between the two radii, no higher than asked", () => {
    const bands = planBackdrop({ at: [10, 20, 0], r0: 100, r1: 300, height: 60, seed: 1 });
    const pts = all(bands).flat() as Pt[];
    expect(pts.length).toBeGreaterThan(1000);
    for (const [x, y, z] of pts) {
      const r = Math.hypot(x - 10, y - 20);
      expect(r).toBeGreaterThanOrEqual(100 - 1e-6);
      expect(r).toBeLessThanOrEqual(300 + 1e-6);
      expect(z).toBeLessThanOrEqual(60 + 1e-9);
    }
    // peaks reach well up, and the inner edge stays low
    expect(Math.max(...pts.map((p) => p[2]))).toBeGreaterThan(30);
  });
  it("faces up, like any ground (so the side seen from the model is the front)", () => {
    const bands = planBackdrop({ at: [0, 0, 0], r0: 100, r1: 300, height: 60, seed: 2 });
    for (const [a, b, c] of all(bands) as Pt[][]) {
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      expect(n[2]).toBeGreaterThan(0);
    }
  });
});
