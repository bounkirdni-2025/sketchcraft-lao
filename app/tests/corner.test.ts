// Move a single corner (#596): the corner under a snapped point is found when the point is a few micrometres off it
// (the snap reads single-precision lines), only in the open group, and with the far ends of all its lines.
import { describe, expect, it } from "vitest";
import type { EdgeInfo, Vec3 } from "../src/engine";
import { CORNER_MATCH_M, cornerNear } from "../src/viewport/corner";

const edge = (id: number, va: number, a: Vec3, vb: number, b: Vec3, group: number | null = null): EdgeInfo =>
  ({ id, va, a, vb, b, group, curve: null, soft: false, seam: false, draft: null }) as EdgeInfo;

// a corner of a box drawn freehand, its three lines
const C: Vec3 = [3.9876543, 0.1234567, 2.6123457];
const box = [edge(1, 7, C, 8, [0.0456789, 0.1234567, 2.6123457]), edge(2, 7, C, 9, [3.9876543, 2.8765432, 2.6123457]), edge(3, 10, [3.9876543, 0.1234567, 0], 7, C)];

describe("cornerNear", () => {
  it("finds a freehand corner from a point micrometres off it (the snap's single-precision copy)", () => {
    const off: Vec3 = [C[0] + 7e-6, C[1] - 3e-6, C[2] + 2e-6];
    const c = cornerNear(box, null, off)!;
    expect(c.id).toBe(7);
    expect(c.at).toEqual(C);
    expect(c.far).toHaveLength(3);
  });
  it("finds nothing past the match distance", () => {
    expect(cornerNear(box, null, [C[0] + 2 * CORNER_MATCH_M, C[1], C[2]])).toBeNull();
  });
  it("only looks in the open group", () => {
    const grouped = box.map((e) => ({ ...e, group: 5 }));
    expect(cornerNear(grouped, null, C)).toBeNull();
    expect(cornerNear(grouped, 5, C)?.id).toBe(7);
  });
  it("takes the nearest of two close corners", () => {
    const near: Vec3 = [C[0] + 4e-4, C[1], C[2]];
    const two = [...box, edge(4, 11, near, 12, [9, 9, 9])];
    expect(cornerNear(two, null, [C[0] + 3e-4, C[1], C[2]])?.id).toBe(11);
  });
});
