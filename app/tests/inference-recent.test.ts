// #516: on an empty view the Line tool still snapped to "invisible reference points", and could go up or down off the
// ground with nothing there. Remembered points the model no longer has are dropped, and lining up with a point along
// the axis that leaves the surface under the cursor (blue over the ground) is not offered.
import { PerspectiveCamera, Vector3, type Camera } from "three";
import { beforeEach, expect, it } from "vitest";
import type { Scene } from "../src/engine";
import { forgetRecent, infer, pruneRecent, type InferEnv } from "../src/inference";

const W = 800, H = 600;
type Seg = [number, number, number, number, number, number];
const scene = (segs: Seg[]): Scene => ({ edges: segs.flat(), guides: [], edgeList: [] }) as unknown as Scene;
function persp(): Camera {
  const c = new PerspectiveCamera(50, W / H, 0.1, 500);
  c.position.set(12, -10, 7);
  c.up.set(0, 0, 1);
  c.lookAt(3.5, 3, 0);
  c.updateMatrixWorld();
  c.updateProjectionMatrix();
  return c;
}
const env = (camera: Camera, segs: Seg[]): InferEnv => ({ camera, rect: { left: 0, top: 0, width: W, height: H } as DOMRect, scene: scene(segs), pick: () => null, groundZ: 0 });
function over(camera: Camera, p: Vector3) {
  const q = p.clone().project(camera);
  return { clientX: (q.x * 0.5 + 0.5) * W, clientY: (-q.y * 0.5 + 0.5) * H };
}
const edge: Seg = [3, 3, 0, 4, 3, 0];
const mid = new Vector3(3.5, 3, 0);

beforeEach(() => forgetRecent());

it("doesn't line up straight up from a ground point while the cursor is over the ground", () => {
  const E = env(persp(), [edge]);
  expect(infer(E, over(E.camera, mid)).kind).toBe("midpoint");
  const sn = infer(E, over(E.camera, new Vector3(3.5, 3, 1.5)));
  expect(sn.kind).toBe("ground");
  expect(sn.p.z).toBeCloseTo(0, 9);
});

it("still lines up level with a point along the ground", () => {
  const E = env(persp(), [edge]);
  infer(E, over(E.camera, mid));
  const sn = infer(E, over(E.camera, new Vector3(3.5, 0.5, 0)));
  expect(sn.label).toBe("From Point");
  expect(sn.axis).toBe(1);
});

it("forgets points the model no longer has", () => {
  const E = env(persp(), [edge]);
  infer(E, over(E.camera, mid));
  // the edge is erased: nothing to line up with any more
  const empty = env(E.camera, []);
  pruneRecent(empty.scene);
  const sn = infer(empty, over(E.camera, new Vector3(3.5, 0.5, 0)));
  expect(sn.kind).toBe("ground");
});

it("keeps points the model still has", () => {
  const E = env(persp(), [edge]);
  infer(E, over(E.camera, mid));
  pruneRecent(E.scene);
  expect(infer(E, over(E.camera, new Vector3(3.5, 0.5, 0))).label).toBe("From Point");
});

// #520: an edge rested on gives a direction to draw parallel to, and a line to run along past its ends
const slant: Seg = [2, 2, 0, 4, 3, 0];
const along = new Vector3(2, 1, 0).normalize();
const rest = (E: InferEnv) => {
  // a quarter of the way along: on the edge, away from its ends and middle
  const sn = infer(E, over(E.camera, new Vector3(2.5, 2.25, 0)));
  expect(sn.kind).toBe("on-edge");
};

it("drawing from a point, locks parallel to an edge rested on", () => {
  const E = env(persp(), [slant]);
  rest(E);
  const anchor = new Vector3(5, 0, 0);
  const sn = infer(E, over(E.camera, anchor.clone().addScaledVector(along, 1.5)), { anchor });
  expect(sn.kind).toBe("parallel");
  expect(sn.label).toBe("Parallel to Edge");
  const d = sn.p.clone().sub(anchor).normalize();
  expect(Math.abs(d.dot(along))).toBeCloseTo(1, 6);
  expect(sn.ref?.map((v) => v.toArray())).toEqual([[2, 2, 0], [4, 3, 0]]);
});

it("runs along an edge's line past its end", () => {
  const E = env(persp(), [slant]);
  rest(E);
  const past = new Vector3(4, 3, 0).addScaledVector(along, 1);
  const sn = infer(E, over(E.camera, past));
  expect(sn.kind).toBe("extension");
  expect(sn.p.distanceTo(past)).toBeLessThan(1e-6);
  expect(sn.from?.toArray()).toEqual([4, 3, 0]);
});

it("an erased edge gives neither", () => {
  const E = env(persp(), [slant]);
  rest(E);
  const empty = env(E.camera, []);
  pruneRecent(empty.scene);
  const past = new Vector3(4, 3, 0).addScaledVector(along, 1);
  expect(infer(empty, over(E.camera, past)).kind).toBe("ground");
});
