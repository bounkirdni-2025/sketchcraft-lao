// The Blueprint trace plugin (core/plugins/blueprint-trace/main.js, #530) under Node: the rooms-from-walls step over a real
// trace of the shipped sample plan (the engine's trace_plan answer, kept in blueprint-sample-trace.json), and a whole tool
// run against a recording ctx: pick, two clicks and a typed length, the preview form, Build, check.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

type Cmd = Record<string, unknown>;
const dir = path.resolve(__dirname, "../../core/plugins/blueprint-trace");
const code = fs.readFileSync(path.join(dir, "main.js"), "utf8");
const manifest = JSON.parse(fs.readFileSync(path.join(dir, "plugin.json"), "utf8"));
const trace = JSON.parse(fs.readFileSync(path.resolve(__dirname, "blueprint-sample-trace.json"), "utf8"));

interface Tool {
  start: (ctx: unknown) => Promise<void>;
  click: (ctx: unknown, at: { point: number[] }) => Promise<void>;
  move: (ctx: unknown, at: { point: number[] }) => void;
}
function load() {
  const tools: Record<string, Tool> = {};
  const box = { module: { exports: {} as Record<string, (...a: never[]) => unknown> }, sketchcraft: { command: () => {}, tool: (id: string, t: Tool) => (tools[id] = t) } };
  vm.runInContext(code, vm.createContext(box as unknown as Record<string, unknown>));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { lib: box.module.exports as any, tools };
}
const { lib, tools } = load();

describe("the manifest", () => {
  it("is one tool with an icon, needs 0.3.17 and no network", () => {
    expect(manifest.commands).toHaveLength(1);
    expect(manifest.commands[0]).toMatchObject({ id: "blueprint-trace", tool: true });
    expect(String(manifest.commands[0].icon)).toContain("<svg");
    expect(manifest.requires).toBe("0.3.17");
    expect(manifest.network).toBeUndefined();
    expect(fs.statSync(path.join(dir, "sample-plan.png")).size).toBeLessThan(4 << 20);
  });
});

describe("base64", () => {
  it("matches btoa", () => {
    for (const n of [0, 1, 2, 3, 4, 100]) {
      const b = Uint8Array.from({ length: n }, (_, i) => (i * 37 + 5) & 255);
      expect(lib.toBase64(b)).toBe(btoa(String.fromCharCode(...b)));
    }
  });
});

describe("rooms from the traced walls", () => {
  const plan = lib.planFromTrace(trace, trace.height);
  it("finds the sample's five rooms as rectangles on the walls' centrelines", () => {
    expect(plan.rooms).toHaveLength(5);
    for (const r of plan.rooms) expect(r.rect).toHaveLength(4);
    // the whole house is 9.76 m wide (780 px at 80 px/m) and 8.5 m deep
    const right = Math.max(...plan.rooms.map((r: { rect: number[] }) => r.rect[0] + r.rect[2]));
    const left = Math.min(...plan.rooms.map((r: { rect: number[] }) => r.rect[0]));
    expect(right - left).toBeCloseTo(9.76, 1);
    expect(plan.thickness).toBeCloseTo(0.2, 2);
  });
  it("puts each door and window between the rooms (or outside) on its two sides", () => {
    // 4 doors and 5 windows; the fifth is in the wall between the stair room and the hall, and a window between two rooms is an opening
    expect(plan.openings).toHaveLength(9);
    expect(plan.openings.filter((o: { kind: string }) => o.kind === "door")).toHaveLength(4);
    expect(plan.openings.filter((o: { kind: string }) => o.kind === "window")).toHaveLength(4);
    expect(plan.openings.filter((o: { kind: string }) => o.kind === "opening")).toHaveLength(1);
    const names = new Set(plan.rooms.map((r: { name: string }) => r.name));
    for (const o of plan.openings as { between: string[]; side?: string }[]) {
      expect(o.between).toHaveLength(2);
      expect(names.has(o.between[0])).toBe(true);
      // a window is always in an outside wall; one side says which
      if (o.between[1] === "outside") expect(["north", "south", "east", "west"]).toContain(o.side);
      else expect(names.has(o.between[1])).toBe(true);
    }
    for (const w of plan.openings.filter((o: { kind: string }) => o.kind === "window")) expect(w.between[1]).toBe("outside");
  });
  it("says nothing for a picture with no walls, and counts in plain words", () => {
    expect(lib.planFromTrace({ scale: 80, walls: [] }, 100).rooms).toEqual([]);
    expect(lib.summary(trace)).toBe("Found 8 walls (63.5 m of wall), 4 doors, 5 windows, 0 passages and 1 stair run.");
  });
  it("makes an L-shaped outline for an L-shaped plan", () => {
    // an L: x 0..6 by y 0..4, and x 0..3 by y 4..8, drawn as 5 walls at 100 px/m on a 900 px tall picture
    const px = (m: number) => m * 100;
    const wall = (x0: number, y0: number, x1: number, y1: number) => ({ x0: px(x0), y0: 900 - px(y0), x1: px(x1), y1: 900 - px(y1), thickness: 20 });
    const t = { scale: 100, thickness: 20, walls: [wall(0, 0, 6, 0), wall(6, 0, 6, 4), wall(6, 4, 3, 4), wall(3, 4, 3, 8), wall(3, 8, 0, 8), wall(0, 8, 0, 0)], doors: [], windows: [], passages: [] };
    const p = lib.planFromTrace(t, 900);
    expect(p.rooms).toHaveLength(1);
    expect(p.rooms[0].polygon).toHaveLength(6);
  });
});

describe("a whole run", () => {
  function recorder(answers: (Record<string, unknown> | null)[], buildError?: (n: number) => string | null) {
    const log: Cmd[] = [];
    const toasts: string[] = [];
    const shown: { text?: string }[] = [];
    const forms: { title?: string; text?: string; fields?: { id: string; type?: string }[] }[] = [];
    const previews: unknown[][] = [];
    let finished = false;
    let gid = 40;
    let builds = 0;
    const ctx = {
      selection: { faces: [], edges: [], groups: [], instances: [] },
      units: "m",
      ask: async (f: { title?: string; text?: string; fields?: { id: string; type?: string }[] }) => (forms.push(f), answers.shift() ?? null),
      run: async (c: Cmd): Promise<Cmd> => {
        log.push(JSON.parse(JSON.stringify(c)));
        if (c.cmd === "trace_plan") return c.scale === undefined ? { ok: true, width: 1100, height: 1000, deskew_deg: 0, shrunk: false, image: "data:image/png;base64,AAAA" } : { ok: true, ...trace };
        if (c.cmd === "begin_group") return { ok: true, group: ++gid };
        if (c.cmd === "faces") return { ok: true, faces: [{ id: 7, outer: [[0, 0, 0], [12, 0, 0], [12, 10.909090909090908, 0], [0, 10.909090909090908, 0]] }] };
        if (c.cmd === "floorplan_build") {
          const e = buildError?.(builds++);
          return e ? { ok: false, error: e } : { ok: true, rooms: (c.floors as { rooms: unknown[] }[])[0].rooms.length };
        }
        if (c.cmd === "check") return { ok: true, rooms: { count: 5, list: [{ name: "Room 1", enclosed: true, reachable: true }, { name: "Room 2", enclosed: true, reachable: false }] }, problems: ["1 pair(s) of parts overlap"] };
        return { ok: true };
      },
      toast: (t: string) => toasts.push(t),
      show: (r: { text?: string }) => shown.push(r),
      hint: () => {},
      anchor: () => {},
      preview: (l: unknown[]) => previews.push(l),
      finish: () => (finished = true),
    };
    return { ctx, log, toasts, shown, forms, previews, done: () => finished };
  }
  const file = { name: "my house.png", bytes: new Uint8Array([1, 2, 3, 4]) };
  // the setup board is 12 m across the longer side (1100 px): 0.010909 m a pixel; the top dimension is 780 px
  const k = 12 / 1100;
  const press = async (r: ReturnType<typeof recorder>, a: number[], b: number[]) => {
    await tools["blueprint-trace"].click(r.ctx, { point: a });
    await tools["blueprint-trace"].click(r.ctx, { point: b });
  };

  it("picks, scales, previews, builds and checks, and the build is the only change after the preview", async () => {
    const r = recorder([{ file }, { len: 9.76 }, { height: 2.7, thick: 0.2, stairs: false, back: false }]);
    await tools["blueprint-trace"].start(r.ctx);
    expect(r.log[0]).toMatchObject({ cmd: "trace_plan", data: "AQIDBA==" });
    // the setup board: a group with a polygon on the ground and the picture on it
    expect(r.log.filter((c) => c.cmd === "begin_group")[0]).toMatchObject({ name: "Blueprint image (setup)" });
    expect(r.log.find((c) => c.cmd === "texture")).toMatchObject({ name: "Blueprint my house" });
    // ...its corners set outright (the picture's top-left on the board's top-left), not projected
    const uv = (r.log.find((c) => c.cmd === "uv_set") as { uv: Record<string, number[][]> }).uv["7"].flat();
    uv.forEach((v, i) => expect(v).toBeCloseTo([0, 0, 1, 0, 1, 1, 0, 1][i], 9));
    const before = r.log.length;
    // two clicks on the dimension string's ends, 780 px apart
    await press(r, [160 * k, 1000 * k - 100 * k, 0], [940 * k, 1000 * k - 100 * k, 0]);
    const sent = r.log.slice(before);
    const traceCall = sent.find((c) => c.cmd === "trace_plan")!;
    expect(traceCall.scale as number).toBeCloseTo(780 / 9.76, 1);
    expect(traceCall.deskew).toBe(false);
    // the form before Build says what was found
    const found = r.forms.find((f) => f.title?.includes("what was found"))!;
    expect(found.text).toContain("Found 8 walls");
    expect(found.text).toContain("close in 5 rooms");
    expect(found.fields!.map((f) => f.id)).toEqual(["height", "thick", "stairs", "back"]);
    expect(r.previews.some((p) => p.length > 20)).toBe(true);
    // nothing was changed before Build but the setup board going out
    const order = sent.map((c) => c.cmd);
    expect(order.indexOf("delete")).toBeGreaterThan(order.indexOf("trace_plan"));
    expect(order.indexOf("floorplan_build")).toBeGreaterThan(order.indexOf("delete"));
    expect(order.indexOf("check")).toBeGreaterThan(order.indexOf("floorplan_build"));
    const build = sent.find((c) => c.cmd === "floorplan_build") as { floors: { rooms: unknown[]; openings: unknown[]; stairs?: unknown }[]; wall_height: number };
    expect(build.floors[0].rooms).toHaveLength(5);
    expect(build.floors[0].openings).toHaveLength(9);
    expect(build.floors[0].stairs).toBeUndefined();
    expect(build.wall_height).toBe(2.7);
    expect(sent.find((c) => c.cmd === "tag")).toMatchObject({ tag: "Blueprint image" });
    expect(r.done()).toBe(true);
    expect(r.shown[0].text).toContain("5 rooms built.");
    expect(r.shown[0].text).toContain("No door reaches: Room 2");
    expect(r.shown[0].text).not.toContain("overlap");
    expect(r.shown[0].text).toContain("One Undo");
  });

  it("builds the stairs when asked, and leaves them out when the engine refuses them", async () => {
    const r = recorder([{ file }, { len: 9.76 }, { height: 2.7, thick: 0.2, stairs: true, back: false }], (n) => (n === 0 ? "floors[0].stairs[0]: a 2.70 m stair needs about 3.70 m of run" : null));
    await tools["blueprint-trace"].start(r.ctx);
    await press(r, [160 * k, 0.5, 0], [940 * k, 0.5, 0]);
    const builds = r.log.filter((c) => c.cmd === "floorplan_build") as { floors: { stairs?: unknown[] }[] }[];
    expect(builds).toHaveLength(2);
    expect(builds[0].floors[0].stairs).toHaveLength(1);
    expect(builds[1].floors[0].stairs).toBeUndefined();
    expect(r.shown[0].text).toContain("stairs didn't fit");
  });

  it("drops an opening the engine refuses and tries again", async () => {
    const r = recorder([{ file }, { len: 9.76 }, { height: 2.7, thick: 0.2, back: false, stairs: false }], (n) => (n === 0 ? "floors[0].openings[3]: the 1.08 m opening does not fit" : null));
    await tools["blueprint-trace"].start(r.ctx);
    await press(r, [160 * k, 0.5, 0], [940 * k, 0.5, 0]);
    const builds = r.log.filter((c) => c.cmd === "floorplan_build") as { floors: { openings: unknown[] }[] }[];
    expect(builds.map((b) => b.floors[0].openings.length)).toEqual([9, 8]);
    expect(r.shown[0].text).toContain("1 opening the engine couldn't place was left out");
  });

  it("goes back without building when asked, or when the form is cancelled, or the scale is nonsense", async () => {
    for (const answers of [[{ file }, { len: 9.76 }, { height: 2.7, thick: 0.2, back: true }], [{ file }, { len: 9.76 }, null], [{ file }, null], [{ file }, { len: 0.0001 }]]) {
      const r = recorder(answers as Record<string, unknown>[]);
      await tools["blueprint-trace"].start(r.ctx);
      await press(r, [160 * k, 0.5, 0], [940 * k, 0.5, 0]);
      expect(r.log.some((c) => c.cmd === "floorplan_build" || c.cmd === "delete")).toBe(false);
      expect(r.done()).toBe(false);
    }
    // two clicks on the same spot are no length
    const r = recorder([{ file }]);
    await tools["blueprint-trace"].start(r.ctx);
    await press(r, [1, 1, 0], [1.001, 1, 0]);
    expect(r.toasts[0]).toContain("too close");
  });

  it("stops quietly when the file isn't picked, and says why when the engine can't read it", async () => {
    const r = recorder([null]);
    await tools["blueprint-trace"].start(r.ctx);
    expect(r.done()).toBe(true);
    expect(r.log).toEqual([]);
    const bad = recorder([{ file }]);
    bad.ctx.run = async () => ({ ok: false, error: "that isn't a picture I can read" });
    await tools["blueprint-trace"].start(bad.ctx);
    expect(bad.toasts).toEqual(["that isn't a picture I can read"]);
    expect(bad.done()).toBe(true);
  });
});
