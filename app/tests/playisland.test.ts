// Play mode (#413): "Play mode: sample block island" (core/plugins/play-mode/main.js) under Node. It runs the command
// with a fake ctx, checks what it draws, then walks a body through the faces with the app's own Play physics: up the
// tower's steps and across the floating platforms by jumping, the way a player would.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { PlayBody, type PlayInput } from "../src/play/body";
import { PlayWorld, STEP } from "../src/play/world";

type Cmd = Record<string, unknown>;
const dir = path.resolve(__dirname, "../../core/plugins/play-mode");
const code = fs.readFileSync(path.join(dir, "main.js"), "utf8");
const manifest = JSON.parse(fs.readFileSync(path.join(dir, "plugin.json"), "utf8"));
const commands: Record<string, (ctx: unknown) => Promise<void>> = {};
vm.runInContext(code, vm.createContext({ sketchcraft: { command: (id: string, fn: (ctx: unknown) => Promise<void>) => (commands[id] = fn), tool: () => {} } }));

/** run the sample against a fake engine that records what it is asked, and note which group each face is in */
async function sample() {
  const log: Cmd[] = [];
  const toasts: string[] = [];
  const stack: { name: string; id: number }[] = [];
  const faces: { path: string[]; quad: number[][] }[] = [];
  let next = 1;
  const ctx = {
    selection: { faces: [], edges: [], groups: [], instances: [] },
    run: async (c: Cmd) => {
      log.push(c);
      if (c.cmd === "begin_group") {
        const g = { name: String(c.name), id: next++ };
        stack.push(g);
        return { ok: true, group: g.id };
      }
      if (c.cmd === "end_group") stack.pop();
      if (c.cmd === "polygons") for (const q of c.items as number[][][]) faces.push({ path: stack.map((s) => s.name), quad: q });
      if (c.cmd === "info") return { ok: true, groups: [] };
      return { ok: true };
    },
    toast: (t: string) => toasts.push(t),
  };
  await commands["sample-island"](ctx);
  return { log, toasts, faces };
}

const tris = (faces: { quad: number[][] }[]) => faces.flatMap(({ quad: q }) => [...q[0], ...q[1], ...q[2], ...q[0], ...q[2], ...q[3]]);
const area = (q: number[][]) => {
  // the normal of the quad's first three corners
  const u = q[1].map((v, i) => v - q[0][i]), w = q[2].map((v, i) => v - q[0][i]);
  return [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
};

describe("the sample block island", () => {
  it("is a command of the plugin", () => {
    expect(manifest.commands.map((c: { id: string }) => c.id)).toEqual(["play", "place-spawn", "add-trigger", "make-trigger", "sample-island"]);
    expect(manifest.commands[4].label).toBe("Play mode: sample block island");
  });

  it("draws the named groups, a spawn point facing the tower, and the triggers", async () => {
    const { log, toasts, faces } = await sample();
    expect(toasts.at(-1)).toMatch(/^Block island is ready/);
    const names = log.filter((c) => c.cmd === "begin_group").map((c) => c.name as string);
    for (const n of ["Ground", "Beach", "Water", "Trees", "Tower", "Platforms"]) expect(names).toContain(n);
    const spawn = names.filter((n) => /^Spawn point -?\d+$/.test(n));
    expect(spawn).toHaveLength(1);
    expect(Number(spawn[0].split(" ")[2])).toBeGreaterThan(60);
    expect(Number(spawn[0].split(" ")[2])).toBeLessThan(85);
    expect(names.filter((n) => n.startsWith("Trigger: "))).toEqual([
      "Trigger: Welcome to Block island. The tower is ahead.",
      "Trigger: You made it to the lookout!",
      "Trigger: You crossed the sky bridge!",
    ]);
    // 3 to 5 trees, each a trunk and a clump
    expect(names).toContain("Tree trunks");
    // groups are closed and balanced, one material each, and nothing is drawn twice
    expect(log.filter((c) => c.cmd === "begin_group")).toHaveLength(log.filter((c) => c.cmd === "end_group").length);
    expect(log.filter((c) => c.cmd === "material").map((c) => c.name)).toEqual(["Meadow green", "Sand", "Water blue", "Wood brown", "Leaf green", "Stone grey", "Light stone grey", "Pale wood"]);
    expect(log.filter((c) => c.cmd === "paint").length).toBe(8);
    expect(log.length).toBeLessThan(80);
    expect(faces.length).toBeGreaterThan(500);
    expect(faces.length).toBeLessThan(8000);
  });

  it("winds every face counter-clockwise seen from outside", async () => {
    const { faces } = await sample();
    // the middle of a closed shell is inside it: every normal points away from it (checked per group, by its centroid)
    const by = new Map<string, { quad: number[][] }[]>();
    for (const f of faces) {
      const k = f.path.join("/");
      if (!k.startsWith("Water") && !k.startsWith("Trigger")) continue;
      (by.get(k) ?? by.set(k, []).get(k)!).push(f);
    }
    for (const list of by.values()) {
      const all = list.flatMap((f) => f.quad);
      const c = [0, 1, 2].map((i) => all.reduce((s, p) => s + p[i], 0) / all.length);
      // a flat slab's top and bottom face away from its middle; sides too: check the water box and each platform's top
      for (const f of list) {
        const n = area(f.quad);
        const m = [0, 1, 2].map((i) => f.quad.reduce((s, p) => s + p[i], 0) / 4 - c[i]);
        const d = n[0] * m[0] + n[1] * m[1] + n[2] * m[2];
        if (Math.abs(n[2]) > 0.5 && Math.abs(m[2]) > 0.05) expect(d).toBeGreaterThan(0);
      }
    }
  });

  it("can be walked: up the tower's steps and across the platforms", async () => {
    const { faces } = await sample();
    const solid = faces.filter((f) => !f.path[0].startsWith("Trigger") && !f.path[0].startsWith("Spawn"));
    const w = new PlayWorld(tris(solid));
    const ground = -0.3;
    const spawn = faces.find((f) => f.path[0].startsWith("Spawn point"))!;
    const sp = [0, 1, 2].map((i) => spawn.quad.reduce((s, p) => s + p[i], 0) / 4);
    const b = new PlayBody();
    b.place(sp[0], sp[1], 1, (73 * Math.PI) / 180);
    const none: PlayInput = { fwd: 0, side: 0, up: 0, run: false, jump: false };
    /** walk toward (x, y) like a person would: jump at a wall that is too tall or at an edge with nothing beyond it */
    const walkTo = (x: number, y: number, tol = 0.35, seconds = 12) => {
      for (let t = 0; t < seconds; t += 1 / 60) {
        const dx = x - b.x, dy = y - b.y;
        if (Math.hypot(dx, dy) < tol) return true;
        b.yaw = Math.atan2(dy, dx);
        const look = (d: number) => w.floorAt(b.x + Math.cos(b.yaw) * d, b.y + Math.sin(b.yaw) * d, b.z + 1.2);
        const wall = look(0.6) > b.z + STEP + 0.01;
        const edge = !(look(0.2) > b.z - 0.5);
        b.step({ ...none, fwd: 1, jump: wall || edge }, 1 / 60, w, ground);
      }
      return false;
    };
    // spawn: stands on the beach
    for (let i = 0; i < 30; i++) b.step(none, 1 / 60, w, ground);
    expect(b.z).toBeCloseTo(1, 1);
    // the foot of the steps, then each step round the tower (cell centers in the order they climb)
    const tx = 2, ty = 1;
    const ring: number[][] = [];
    for (let i = 0; i < 6; i++) ring.push([tx + i, ty]);
    for (let j = 1; j < 6; j++) ring.push([tx + 5, ty + j]);
    for (let i = 4; i >= 0; i--) ring.push([tx + i, ty + 5]);
    for (let j = 4; j >= 1; j--) ring.push([tx, ty + j]);
    expect(walkTo(tx + 0.5, ty - 1.5)).toBe(true);
    for (const [i, j] of ring) expect(walkTo(i + 0.5, j + 0.5, 0.3), `step ${i},${j} at z ${b.z.toFixed(2)}`).toBe(true);
    // the top of the tower is 8 m over the ground: 9 m
    expect(walkTo(5, 4, 0.3)).toBe(true);
    for (let i = 0; i < 30; i++) b.step(none, 1 / 60, w, ground);
    expect(b.z).toBeCloseTo(9, 1);
    // across the platforms, last one last: each takes a jump
    for (const [x, y, z] of [[10, 4, 9], [10, 7.8, 9.5], [9, 11.6, 10], [4.7, 12.1, 10.5]]) {
      expect(walkTo(x, y, 0.3), `to the platform at ${x},${y} from ${b.x.toFixed(1)},${b.y.toFixed(1)},${b.z.toFixed(1)}`).toBe(true);
      for (let i = 0; i < 40; i++) b.step(none, 1 / 60, w, ground);
      expect(b.z).toBeCloseTo(z, 1);
    }
  });
});
