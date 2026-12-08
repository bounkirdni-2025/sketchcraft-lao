// Play mode (#413): the collision world, the walking body, the game pieces found by name, what the view leaves out,
// and the Play mode plugin (core/plugins/play-mode/main.js) under Node.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import type { Scene } from "../src/engine";
import { PlayBody, type PlayInput } from "../src/play/body";
import { withoutGroups } from "../src/play/hide";
import { findMarkers, spawnName, triggerName, triggersAt } from "../src/play/markers";
import { EYE, HEIGHT, PlayWorld, STEP } from "../src/play/world";

/** a quad (two triangles) with these corners */
const quad = (a: number[], b: number[], c: number[], d: number[]) => [...a, ...b, ...c, ...a, ...c, ...d];
/** a flat floor over x0..x1, y0..y1 at height z */
const floor = (x0: number, x1: number, y0: number, y1: number, z = 0) => quad([x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]);
/** a wall along y = y0 from x0 to x1, from z0 up to z1 */
const wallY = (x0: number, x1: number, y0: number, z0: number, z1: number) => quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]);
/** a wall along x = x0 from y0 to y1 */
const wallX = (y0: number, y1: number, x0: number, z0: number, z1: number) => quad([x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [x0, y0, z1]);

const none: PlayInput = { fwd: 0, side: 0, up: 0, run: false, jump: false };
const fwd: PlayInput = { ...none, fwd: 1 };

/** walk a body for `s` seconds in 1/60 s steps */
function go(b: PlayBody, w: PlayWorld | null, inp: PlayInput, s: number, ground = 0) {
  for (let t = 0; t < s; t += 1 / 60) b.step(inp, 1 / 60, w, ground);
}

describe("the world", () => {
  it("finds the floor under a point, the highest one that is not above the reach", () => {
    const w = new PlayWorld([...floor(0, 10, 0, 10, 0), ...floor(0, 10, 0, 10, 3)]);
    expect(w.floorAt(5, 5, 1)).toBeCloseTo(0);
    expect(w.floorAt(5, 5, 3.2)).toBeCloseTo(3);
    expect(w.floorAt(50, 5, 1)).toBe(-Infinity);
  });
  it("follows a slope", () => {
    const w = new PlayWorld(quad([0, 0, 0], [10, 0, 0], [10, 10, 5], [0, 10, 5]));
    expect(w.floorAt(5, 4, 9)).toBeCloseTo(2);
    expect(w.floorAt(5, 8, 9)).toBeCloseTo(4);
  });
  it("finds the lowest thing over a floor", () => {
    const w = new PlayWorld([...floor(0, 10, 0, 10, 0), ...floor(0, 10, 0, 10, 2.4), ...floor(0, 10, 0, 10, 5)]);
    expect(w.ceilingAbove(5, 5, 0)).toBeCloseTo(2.4);
    expect(w.ceilingAbove(5, 5, 5)).toBe(Infinity);
  });
  it("pushes a body out of a wall, whichever way the wall faces", () => {
    const w = new PlayWorld(wallY(-5, 5, 0, 0, 3));
    const [, y] = w.pushOut(0, 0.1, 0);
    expect(y).toBeGreaterThan(0.3);
    const [, y2] = w.pushOut(0, -0.1, 0);
    expect(y2).toBeLessThan(-0.3);
    // far from it: untouched
    expect(w.pushOut(0, 4, 0)).toEqual([0, 4]);
  });
  it("lets a step under the step height pass and stops a taller one", () => {
    const low = new PlayWorld(wallY(-5, 5, 0, 0, STEP - 0.05));
    expect(low.pushOut(0, 0.05, 0)[1]).toBeCloseTo(0.05);
    const high = new PlayWorld(wallY(-5, 5, 0, 0, STEP + 0.3));
    expect(high.pushOut(0, 0.05, 0)[1]).toBeGreaterThan(0.3);
  });
  it("lets a body through a doorway but not past the lintel's wall", () => {
    // a wall along y = 0 with a 1 m gap from x = -0.5 to 0.5 and a lintel above 2 m
    const w = new PlayWorld([...wallY(-5, -0.5, 0, 0, 3), ...wallY(0.5, 5, 0, 0, 3), ...wallY(-0.5, 0.5, 0, 2, 3)]);
    expect(w.pushOut(0, 0.02, 0)[1]).toBeCloseTo(0.02);
    expect(w.pushOut(2, 0.02, 0)[1]).toBeGreaterThan(0.3);
  });
  it("skips what it is told to ignore", () => {
    const tris = wallY(-5, 5, 0, 0, 3);
    const w = new PlayWorld(tris, [1, 1]);
    expect(w.pushOut(0, 0.1, 0)[1]).toBeCloseTo(0.1);
  });
  it("looks only at what is near: a big model costs a step no more than a small one", () => {
    // 20 000 little floors in a 200 x 100 patch, a wall in the middle
    const tris: number[] = [];
    for (let i = 0; i < 200; i++) for (let j = 0; j < 100; j++) tris.push(...floor(i, i + 1, j, j + 1, 0));
    tris.push(...wallY(100, 101, 50, 0, 3));
    const w = new PlayWorld(tris);
    expect(w.count).toBe(20001 * 2);
    w.floorAt(120.5, 40.5, 1);
    expect(w.looked).toBeLessThan(10);
    w.pushOut(120.5, 40.5, 0);
    expect(w.looked).toBeLessThan(60);
    expect(w.pushOut(100.5, 50.1, 0)[1]).toBeGreaterThan(50.3);
  });
  it("keeps a ground plane in reach from anywhere without asking every cell", () => {
    const w = new PlayWorld([...floor(-1000, 1000, -1000, 1000, 0), ...wallY(0, 5, 3, 0, 3)]);
    expect(w.floorAt(900, -800, 1)).toBeCloseTo(0);
    expect(w.pushOut(2, 3.1, 0)[1]).toBeGreaterThan(3.3);
  });
});

describe("walking", () => {
  const ground = new PlayWorld(floor(-50, 50, -50, 50, 0));

  it("stands with the eye at eye height, turned the way it was placed", () => {
    const b = new PlayBody();
    b.place(1, 2, 0, Math.PI / 2);
    go(b, ground, none, 0.5);
    expect(b.grounded).toBe(true);
    expect(b.eye[2]).toBeCloseTo(EYE);
    expect(b.look[1]).toBeCloseTo(1);
  });
  it("walks the way it faces and runs faster", () => {
    const a = new PlayBody();
    a.place(0, 0, 0, 0);
    go(a, ground, fwd, 2);
    const r = new PlayBody();
    r.place(0, 0, 0, 0);
    go(r, ground, { ...fwd, run: true }, 2);
    expect(a.x).toBeGreaterThan(5);
    expect(a.x).toBeLessThan(10);
    expect(r.x).toBeGreaterThan(a.x * 1.5);
    expect(Math.abs(a.y)).toBeLessThan(1e-6);
  });
  it("falls to the floor, and to the ground plane where there is none", () => {
    const b = new PlayBody();
    b.place(0, 0, 3);
    go(b, ground, none, 2);
    expect(b.z).toBeCloseTo(0);
    expect(b.grounded).toBe(true);
    const c = new PlayBody();
    c.place(80, 0, 3, 0);
    go(c, ground, none, 2, -1);
    expect(c.z).toBeCloseTo(-1);
  });
  it("jumps and lands", () => {
    const b = new PlayBody();
    b.place(0, 0, 0);
    go(b, ground, none, 0.3);
    let top = 0;
    b.step({ ...none, jump: true }, 1 / 60, ground, 0);
    for (let t = 0; t < 2; t += 1 / 60) {
      b.step(none, 1 / 60, ground, 0);
      top = Math.max(top, b.z);
    }
    expect(top).toBeGreaterThan(0.8);
    expect(top).toBeLessThan(1.6);
    expect(b.z).toBeCloseTo(0);
  });
  it("is stopped by a wall and does not tunnel through a thin one at a run", () => {
    const w = new PlayWorld([...floor(-50, 50, -50, 50, 0), ...wallX(-50, 50, 5, 0, 3)]);
    const b = new PlayBody();
    b.place(0, 0, 0, 0);
    go(b, w, { ...fwd, run: true }, 3);
    expect(b.x).toBeLessThan(5);
    expect(b.x).toBeGreaterThan(4);
  });
  it("climbs stairs of a normal rise and is stopped by a ledge that is too tall", () => {
    // five steps up, 0.2 high and 0.3 deep, from x = 2; then a 1 m ledge at x = 9
    const tris: number[] = floor(-50, 50, -50, 50, 0);
    for (let i = 0; i < 5; i++) {
      const x0 = 2 + i * 0.3;
      const h = (i + 1) * 0.2;
      tris.push(...floor(x0, 50, -50, 50, h));
      tris.push(...wallX(-50, 50, x0, i * 0.2, h));
    }
    const w = new PlayWorld(tris);
    const b = new PlayBody();
    b.place(0, 0, 0, 0);
    go(b, w, fwd, 2.5);
    expect(b.z).toBeCloseTo(1);
    expect(b.grounded).toBe(true);
    // a 1 m wall-high ledge: no way up
    const ledge = new PlayWorld([...floor(-50, 50, -50, 50, 0), ...floor(5, 50, -50, 50, 1), ...wallX(-50, 50, 5, 0, 1)]);
    const c = new PlayBody();
    c.place(0, 0, 0, 0);
    go(c, ledge, fwd, 3);
    expect(c.z).toBeCloseTo(0);
    expect(c.x).toBeLessThan(5);
  });
  it("walks up and down a ramp", () => {
    // a ramp from x = 2 (z 0) to x = 12 (z 3), then flat at 3
    const w = new PlayWorld([...floor(-50, 2, -50, 50, 0), ...quad([2, -50, 0], [12, -50, 3], [12, 50, 3], [2, 50, 0]), ...floor(12, 50, -50, 50, 3)]);
    const b = new PlayBody();
    b.place(0, 0, 0, 0);
    go(b, w, fwd, 4);
    expect(b.x).toBeGreaterThan(12);
    expect(b.z).toBeCloseTo(3);
    // and back down it
    b.yaw = Math.PI;
    go(b, w, fwd, 5);
    expect(b.z).toBeCloseTo(0);
  });
  it("will not walk where there is no room for a head", () => {
    // a floor, and a slab 1.2 m over it from x = 4
    const w = new PlayWorld([...floor(-50, 50, -50, 50, 0), ...floor(4, 50, -50, 50, 1.2)]);
    const b = new PlayBody();
    b.place(0, 0, 0, 0);
    go(b, w, fwd, 3);
    expect(b.x).toBeLessThan(4.01);
    // with room for a head it can go under
    const high = new PlayWorld([...floor(-50, 50, -50, 50, 0), ...floor(4, 50, -50, 50, HEIGHT + 0.5)]);
    const c = new PlayBody();
    c.place(0, 0, 0, 0);
    go(c, high, fwd, 3);
    expect(c.x).toBeGreaterThan(8);
  });
  it("flies through things, up and down, and walks again from where it lets go", () => {
    const w = new PlayWorld([...floor(-50, 50, -50, 50, 0), ...wallX(-50, 50, 5, 0, 30)]);
    const b = new PlayBody();
    b.place(0, 0, 0, 0);
    b.setMode("fly");
    go(b, w, { ...fwd, up: 1 }, 1);
    expect(b.z).toBeGreaterThan(5);
    go(b, w, fwd, 1);
    expect(b.x).toBeGreaterThan(5);
    b.setMode("walk");
    go(b, w, none, 4);
    expect(b.z).toBeCloseTo(0);
  });
  it("turns with the mouse and stops short of straight up", () => {
    const b = new PlayBody();
    b.turn(100, -100000);
    expect(b.yaw).toBeLessThan(0);
    expect(b.pitch).toBeLessThan(1.56);
    expect(b.pitch).toBeGreaterThan(1.5);
  });
});

/** a scene with the parts the markers and the view's filter read */
function sceneWith(groups: { id: number; name: string; parent?: number | null }[], faces: { id: number; group: number | null; z?: number }[]): Scene {
  const tris: number[] = [];
  const triFace: number[] = [];
  const colors: number[] = [];
  const fl = faces.map((f) => ({ id: f.id, normal: [0, 0, 1], outer: [[f.id * 10, 0, f.z ?? 0], [f.id * 10 + 1, 0, f.z ?? 0], [f.id * 10 + 1, 1, (f.z ?? 0) + 2], [f.id * 10, 1, (f.z ?? 0) + 2]], group: f.group, area: 1, material: null, hidden: false }));
  for (const f of fl) {
    const o = f.outer as number[][];
    tris.push(...o[0], ...o[1], ...o[2], ...o[0], ...o[2], ...o[3]);
    triFace.push(f.id, f.id);
    colors.push(1, 1, 1, 1, 1, 1);
  }
  const edgeList = fl.map((f) => ({ id: 100 + f.id, a: f.outer[0], b: f.outer[1], soft: false, group: f.group }));
  const edges = edgeList.flatMap((e) => [...(e.a as number[]), ...(e.b as number[])]);
  return {
    groups: groups.map((g) => ({ id: g.id, name: g.name, faces: 1, tag: null, hidden: false, parent: g.parent ?? null, locked: false })),
    faces: fl,
    positions: Float32Array.from(tris),
    triFace: Uint32Array.from(triFace),
    colors: Float32Array.from(colors),
    backColors: Float32Array.from(colors),
    triTex: new Int32Array(triFace.length).fill(-1),
    edgeList,
    edges: Float32Array.from(edges),
    edgeIds: Uint32Array.from(edgeList.map((e) => e.id)),
  } as unknown as Scene;
}

describe("the game pieces", () => {
  const scene = sceneWith(
    [
      { id: 1, name: "Spawn point 90" },
      { id: 2, name: "Trigger: Welcome home" },
      { id: 3, name: "Walls" },
      { id: 4, name: "Part", parent: 2 },
    ],
    [
      { id: 1, group: 1, z: 1 },
      { id: 2, group: 2, z: 0 },
      { id: 3, group: 3 },
      { id: 4, group: 4, z: 0 },
      { id: 5, group: null },
    ],
  );
  it("finds a spawn point's place and facing, and a trigger's box and message", () => {
    const m = findMarkers(scene);
    expect(m.spawn?.at).toEqual([10.5, 0.5, 1]);
    expect(m.spawn?.yaw).toBeCloseTo(Math.PI / 2);
    expect(m.triggers).toHaveLength(1);
    expect(m.triggers[0].message).toBe("Welcome home");
    // the part inside the trigger belongs to it: the box takes in both
    expect(m.triggers[0].min[0]).toBe(20);
    expect(m.triggers[0].max[0]).toBe(41);
    expect([...m.ids].sort()).toEqual([1, 2, 4]);
  });
  it("reads the names the plugin writes", () => {
    expect(findMarkers(sceneWith([{ id: 1, name: spawnName(-45) }], [{ id: 1, group: 1 }])).spawn?.yaw).toBeCloseTo(-Math.PI / 4);
    expect(findMarkers(sceneWith([{ id: 1, name: "spawn point" }], [{ id: 1, group: 1 }])).spawn?.yaw).toBe(0);
    expect(findMarkers(sceneWith([{ id: 1, name: triggerName("  a   b ") }], [{ id: 1, group: 1 }])).triggers[0].message).toBe("a b");
    expect(findMarkers(sceneWith([{ id: 1, name: "Spawning grounds" }], [{ id: 1, group: 1 }])).spawn).toBeNull();
    expect(findMarkers(null).triggers).toEqual([]);
  });
  it("says which triggers a body is inside", () => {
    const t = findMarkers(scene).triggers;
    expect(triggersAt(t, 20.5, 0.5, 0)).toHaveLength(1);
    expect(triggersAt(t, 5, 0.5, 0)).toHaveLength(0);
    expect(triggersAt(t, 20.5, 0.5, 5)).toHaveLength(0);
  });
  it("leaves the markers out of what the view draws, and out of nothing else", () => {
    const m = findMarkers(scene);
    const shown = withoutGroups(scene, m.ids);
    expect(shown).not.toBe(scene);
    expect(shown.triFace.length).toBe(4);
    expect([...shown.triFace]).toEqual([3, 3, 5, 5]);
    expect(shown.positions.length).toBe(4 * 9);
    expect(shown.colors.length).toBe(4 * 3);
    expect(shown.edgeIds.length).toBe(2);
    expect(shown.edges.length).toBe(12);
    expect(shown.groups).toBe(scene.groups);
    // the scene itself is as it was
    expect(scene.triFace.length).toBe(10);
    // nothing to leave out: the same scene
    expect(withoutGroups(scene, new Set())).toBe(scene);
  });
});

type Cmd = Record<string, unknown>;
const dir = path.resolve(__dirname, "../../core/plugins/play-mode");
const manifest = JSON.parse(fs.readFileSync(path.join(dir, "plugin.json"), "utf8"));
const commands: Record<string, (ctx: unknown) => Promise<void>> = {};
vm.runInContext(fs.readFileSync(path.join(dir, "main.js"), "utf8"), vm.createContext({ sketchcraft: { command: (id: string, fn: (ctx: unknown) => Promise<void>) => (commands[id] = fn), tool: () => {} } }));

function ctxFor(selection: { faces?: number[]; groups?: number[] }, answers: Record<string, unknown> | null, groups: { id: number; name: string }[] = []) {
  const log: Cmd[] = [];
  const toasts: string[] = [];
  const ctx = {
    selection: { faces: selection.faces ?? [], edges: [], groups: selection.groups ?? [], instances: [] },
    units: "m",
    ask: async () => answers,
    run: async (c: Cmd) => {
      log.push(c);
      if (c.cmd === "faces") return { ok: true, faces: [{ id: 7, center: [3, 4, 0.5] }] };
      if (c.cmd === "info") return { ok: true, groups };
      if (c.cmd === "begin_group") return { ok: true, group: 50 };
      if (c.cmd === "polygon") return { ok: true, face: 60 };
      return { ok: true };
    },
    toast: (t: string) => toasts.push(t),
  };
  return { ctx, log, toasts };
}

describe("the plugin", () => {
  it("has Play with a toolbar icon and the game piece commands, and needs 0.3.17", () => {
    expect(manifest.name).toBe("Play mode");
    expect(manifest.commands.map((c: { id: string }) => c.id)).toEqual(["play", "place-spawn", "add-trigger", "make-trigger", "sample-island"]);
    expect(manifest.requires).toBe("0.3.17");
    expect(String(manifest.commands[0].icon)).toContain("<svg");
  });
  it("places a spawn point on the picked face, facing the way asked, and takes the old one away", async () => {
    const r = ctxFor({ faces: [7] }, { x: 3, y: 4, z: 0.5, yaw: 270 }, [{ id: 9, name: "Spawn point 0" }, { id: 10, name: "Walls" }]);
    await commands["place-spawn"](r.ctx);
    expect(r.log.find((c) => c.cmd === "delete")).toEqual({ cmd: "delete", ids: [9] });
    expect(r.log.find((c) => c.cmd === "begin_group")).toEqual({ cmd: "begin_group", name: "Spawn point -90" });
    expect(r.log.find((c) => c.cmd === "polygon")?.points).toHaveLength(4);
    expect(r.toasts[0]).toMatch(/Spawn point placed/);
    // and what it names is what the app reads
    expect(findMarkers(sceneWith([{ id: 1, name: "Spawn point -90" }], [{ id: 1, group: 1 }])).spawn?.yaw).toBeCloseTo(-Math.PI / 2);
  });
  it("adds a trigger box named for its message", async () => {
    const r = ctxFor({}, { msg: "  Mind   the step ", w: 2, d: 3, h: 2.5, x: 1, y: 1, z: 0 });
    await commands["add-trigger"](r.ctx);
    expect(r.log.find((c) => c.cmd === "begin_group")).toEqual({ cmd: "begin_group", name: "Trigger: Mind the step" });
    expect(r.log.find((c) => c.cmd === "pushpull")).toMatchObject({ face: 60, distance: 2.5 });
  });
  it("makes the picked groups triggers, or asks for a pick", async () => {
    const a = ctxFor({ groups: [4, 5] }, { msg: "Hello" });
    await commands["make-trigger"](a.ctx);
    expect(a.log.filter((c) => c.cmd === "rename")).toEqual([
      { cmd: "rename", id: 4, name: "Trigger: Hello" },
      { cmd: "rename", id: 5, name: "Trigger: Hello" },
    ]);
    const b = ctxFor({}, { msg: "Hello" });
    await commands["make-trigger"](b.ctx);
    expect(b.toasts[0]).toMatch(/Pick a group/);
    expect(b.log).toEqual([]);
    const c = ctxFor({ groups: [4] }, null);
    await commands["make-trigger"](c.ctx);
    expect(c.log).toEqual([]);
  });
});
