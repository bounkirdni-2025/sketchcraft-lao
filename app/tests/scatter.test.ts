// Scatter's face limit: a face with thousands of corners is refused with a plain message instead of being ear-clipped.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const src = fs.readFileSync(path.resolve(__dirname, "../../core/plugins/scatter/main.js"), "utf8");
// the plugin's own plain working-out function, without the plugin API
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const planScatter: (...a: any[]) => any = new Function("sketchcraft", `${src}\nreturn planScatter;`)({ command: () => {} });

const opts = { upOnly: false, material: "-", tag: "-", mode: "A number", count: 5, density: 1, spacing: 0, low: 100, high: 100, seed: 1, spin: false, lean: false };
const ring = (n: number, r = 5) => Array.from({ length: n }, (_, i) => [r * Math.cos((2 * Math.PI * i) / n), r * Math.sin((2 * Math.PI * i) / n), 0]);
const face = (n: number) => ({ outer: ring(n), inner: [], normal: [0, 0, 1], material: "m", tag: "t" });

describe("scatter planScatter", () => {
  it("scatters on a face with a sensible number of corners", () => {
    const r = planScatter([face(40)], ["Tree"], opts, "-");
    expect(r.error).toBeUndefined();
    expect(r.spots.length).toBe(5);
  });
  it("refuses a face with thousands of corners at once, with a plain message", () => {
    const t = Date.now();
    const r = planScatter([face(5000)], ["Tree"], opts, "-");
    expect(Date.now() - t).toBeLessThan(1000);
    expect(r.error).toMatch(/too many corners|more than \d+ corners/);
  });
  it("skips only the huge face when others can be used", () => {
    const r = planScatter([face(5000), face(12)], ["Tree"], opts, "-");
    expect(r.error).toBeUndefined();
    expect(r.skipped).toBe(1);
  });
});
