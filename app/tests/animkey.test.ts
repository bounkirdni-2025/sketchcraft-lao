import { describe, expect, it } from "vitest";
import { axisAngleToMat, eulerToMat, frameTicks, matToEuler, turnBetween } from "../src/animkey";

describe("the animation rotation maths", () => {
  it("turns Euler degrees into a matrix and back (R = Rz·Ry·Rx)", () => {
    for (const e of [[0, 0, 0], [30, 0, 0], [10, 20, 30], [-45, 60, 15]] as const) {
      const back = matToEuler(eulerToMat([...e] as [number, number, number]));
      for (let i = 0; i < 3; i++) expect(back[i]).toBeCloseTo(e[i], 6);
    }
  });
  it("an axis and angle about Z is the Z rotation", () => {
    const m = axisAngleToMat([0, 0, 1], 90);
    const e = matToEuler(m);
    expect(e[2]).toBeCloseTo(90, 6);
    expect(e[0]).toBeCloseTo(0, 6);
  });
  it("the turn between two orientations is the one that was applied", () => {
    const t = turnBetween([0, 0, 20], [0, 0, 50]);
    expect(Math.abs(t.angle)).toBeCloseTo(30, 5);
    expect(Math.abs(t.axis[2])).toBeCloseTo(1, 5);
  });
});

describe("the Time slider ticks", () => {
  it("puts a labelled tick every 12 frames", () => {
    expect(frameTicks(96)).toEqual({ step: 1, label: 12 });
    expect(frameTicks(2000).step).toBeGreaterThan(1);
    expect(frameTicks(2000).label % 12).toBe(0);
  });
});
