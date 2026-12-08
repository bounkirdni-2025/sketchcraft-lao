// The dope sheet's helpers (app/src/anim.ts) and the Animation timeline plugin (core/plugins/animation/main.js) under Node.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { animRange, animShown, hasKeys, keyAt, keyTimes, neighbourKey, rest, snap, tickEvery, timeAt, toFrame, type AnimData } from "../src/anim";

const key = (t: number, v = 0) => ({ t, v, interp: "auto" as const });
const anim = (tracks: AnimData["tracks"], more: Partial<AnimData> = {}): AnimData => ({ fps: 24, tracks, ...more });

describe("what is shown", () => {
  it("is on with the plugin, or when the model has keys", () => {
    expect(animShown({ anim: null }, false)).toBe(false);
    expect(animShown({}, false)).toBe(false);
    expect(animShown({ anim: anim({}) }, false)).toBe(false);
    expect(animShown({ anim: null }, true)).toBe(true);
    expect(animShown({ anim: anim({ "7": { channels: { px: [key(0)] } } }) }, false)).toBe(true);
    expect(hasKeys(anim({ "7": { channels: { px: [] } } }))).toBe(false);
  });
});

describe("the range", () => {
  it("runs from the first key to the last unless set, and is at least a frame", () => {
    const a = anim({ "1": { channels: { px: [key(1), key(3)] } } });
    expect(animRange(a)).toEqual([1, 3]);
    expect(animRange({ ...a, start: 0, end: 10 })).toEqual([0, 10]);
    expect(animRange(anim({}))).toEqual([0, 1 / 24]);
    // an end before the start is the start
    expect(animRange({ ...a, end: 0.5 })[1]).toBeCloseTo(1 + 1 / 24);
  });
});

describe("frames and times", () => {
  it("snaps to a whole frame and reads the lane position back as a time", () => {
    expect(toFrame(2, 24)).toBe(48);
    expect(snap(0.51, 24)).toBeCloseTo(12 / 24);
    expect(timeAt(100, 200, 2, 24)).toBeCloseTo(1);
    expect(timeAt(-5, 200, 2, 24)).toBe(0);
    expect(timeAt(900, 200, 2, 24)).toBe(2);
    expect(tickEvery(2)).toBe(0.25);
    expect(tickEvery(60)).toBe(5);
  });
  it("knows the resting value of each channel", () => {
    expect(["px", "ry", "sz", "vis"].map((c) => rest(c as never))).toEqual([0, 0, 1, 1]);
  });
});

describe("finding keys", () => {
  const t = { channels: { px: [key(0), key(1, 5)], py: [key(1), key(2)] } };
  it("lists each time once, and finds a key by channel and time", () => {
    expect(keyTimes(t)).toEqual([0, 1, 2]);
    expect(keyTimes(t, "px")).toEqual([0, 1]);
    expect(keyAt(t, "px", 1)?.v).toBe(5);
    expect(keyAt(t, "px", 2)).toBeUndefined();
  });
  it("steps to the next and the previous key", () => {
    const a = anim({ "1": t });
    expect(neighbourKey(a, ["1"], 0, 1)).toBe(1);
    expect(neighbourKey(a, ["1"], 1, 1)).toBe(2);
    expect(neighbourKey(a, ["1"], 2, 1)).toBeNull();
    expect(neighbourKey(a, ["1"], 1, -1)).toBe(0);
    expect(neighbourKey(a, ["1"], 0, -1)).toBeNull();
  });
});

type Cmd = Record<string, unknown>;
const code = fs.readFileSync(path.resolve(__dirname, "../../core/plugins/animation/main.js"), "utf8");
const manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../core/plugins/animation/plugin.json"), "utf8"));
const commands: Record<string, (ctx: unknown) => Promise<void>> = {};
vm.runInContext(code, vm.createContext({ sketchcraft: { command: (id: string, fn: (ctx: unknown) => Promise<void>) => (commands[id] = fn), tool: () => {} } }));

function ctxFor(groups: number[], instances: number[], answers: Record<string, unknown> | null) {
  const log: Cmd[] = [];
  const toasts: string[] = [];
  const asked: { fields: { id: string; value?: unknown }[] }[] = [];
  const ctx = {
    selection: { faces: [], edges: [], groups, instances },
    units: "m",
    ask: async (f: { fields: { id: string; value?: unknown }[] }) => (asked.push(f), answers),
    run: async (c: Cmd) => {
      log.push(c);
      if (c.cmd === "anim_eval") return { ok: true, time: 1.5, poses: [{ position: [1, 2, 3], rotation: [0, 0, 90], scale: [2, 2, 2], visible: false }] };
      if (c.cmd === "anim_key") return { ok: true, time: 1.5, keys: 10 };
      if (c.cmd === "anim_clear") return { ok: true, removed: 4 };
      return { ok: true };
    },
    toast: (t: string) => toasts.push(t),
  };
  return { ctx, log, toasts, asked };
}

describe("the plugin", () => {
  it("has Set key, Clear keys and the sample lamp, needs 0.3.17, and Set key has a toolbar icon", () => {
    expect(manifest.commands.map((c: { id: string }) => c.id)).toEqual(["set-key", "clear-keys", "sample-lamp"]);
    expect(manifest.requires).toBe("0.3.17");
    expect(String(manifest.commands[0].icon)).toContain("<svg");
  });
  it("asks for a pick first", async () => {
    const r = ctxFor([], [], null);
    await commands["set-key"](r.ctx);
    expect(r.toasts[0]).toMatch(/Pick a group/);
    expect(r.log).toEqual([]);
  });
  it("starts the form from the pose at the playhead and keys the pick with the answers", async () => {
    const r = ctxFor([4], [9], { px: 1, py: 2, pz: 3, rx: 0, ry: 0, rz: 90, s: 2, vis: false, curve: "Stepped", ease: "Slow both ends" });
    await commands["set-key"](r.ctx);
    expect(r.asked[0].fields.find((f) => f.id === "px")?.value).toBe(1);
    expect(r.asked[0].fields.find((f) => f.id === "rz")?.value).toBe(90);
    const k = r.log.find((c) => c.cmd === "anim_key")!;
    expect(k).toMatchObject({ ids: [4, 9], position: [1, 2, 3], rotation: [0, 0, 90], scale: 2, visible: false, interp: "stepped", ease: "in_out" });
    expect(k.time).toBeUndefined();
    expect(r.toasts[0]).toBe("Keyed 2 objects at 1.50 s.");
  });
  it("keys nothing when the form is cancelled", async () => {
    const r = ctxFor([4], [], null);
    await commands["set-key"](r.ctx);
    expect(r.log.some((c) => c.cmd === "anim_key")).toBe(false);
  });
  it("clears the picked objects' keys", async () => {
    const r = ctxFor([], [3], null);
    await commands["clear-keys"](r.ctx);
    expect(r.log).toEqual([{ cmd: "anim_clear", ids: [3] }]);
    expect(r.toasts[0]).toBe("Removed 4 keys.");
  });
});
