// The Quantities download (#544) against the real engine: its plugin code runs here with the plugin API stood in (ctx.run
// goes to `sketchcraft serve`, the engine's line-by-line mode), so the sample room, the numbers, the prices and the
// settings kept in the model are the real thing. Needs a built engine: SKETCHCRAFT_BIN, or core's target/release or target/debug (skipped without).
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "../..");
const targets = [process.env.CARGO_TARGET_DIR, path.join(root, "target")].filter(Boolean) as string[];
const bin = [process.env.SKETCHCRAFT_BIN, ...targets.flatMap((t) => [path.join(t, "release/sketchcraft"), path.join(t, "debug/sketchcraft")])].find((p) => p && fs.existsSync(p));

type Reply = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function startEngine() {
  const p: ChildProcessWithoutNullStreams = spawn(bin!, ["serve"], { stdio: ["pipe", "pipe", "inherit"] });
  const waiting: ((r: Reply) => void)[] = [];
  readline.createInterface({ input: p.stdout }).on("line", (l) => waiting.shift()!(JSON.parse(l)));
  const run = (c: object) =>
    new Promise<Reply>((res) => {
      waiting.push(res);
      p.stdin.write(JSON.stringify(c) + "\n");
    });
  return { run, stop: () => p.kill() };
}

/** a plugin's main.js with a fake `sketchcraft`, and a context for each run: answers to its forms, and what is picked */
function loadPlugin(folder: string, engine: ReturnType<typeof startEngine>) {
  const commands: Record<string, (ctx: any) => Promise<void>> = {}; // eslint-disable-line @typescript-eslint/no-explicit-any
  new Function("sketchcraft", fs.readFileSync(path.join(root, "core/plugins", folder, "main.js"), "utf8"))({ command: (id: string, fn: any) => (commands[id] = fn) }); // eslint-disable-line @typescript-eslint/no-explicit-any
  const toasts: string[] = [];
  const out: { selected?: { groups?: number[] }; shown?: { title: string; text?: string; table?: { columns: string[]; rows: (string | number)[][] } }; commands: number } = { commands: 0 };
  /** `answers`: one per form; a function gets the form (to check it) and returns the answers */
  const ctx = (answers: any[] = [], selection: Record<string, number[]> = {}) => ({ // eslint-disable-line @typescript-eslint/no-explicit-any
    selection: { faces: [], edges: [], groups: [], instances: [], ...selection },
    units: "m",
    run: (c: object) => (out.commands++, engine.run(c)),
    ask: async (f: any) => { const a = answers.shift(); return typeof a === "function" ? a(f) : (a ?? null); }, // eslint-disable-line @typescript-eslint/no-explicit-any
    toast: (t: string) => toasts.push(t),
    show: (x: any) => (out.shown = x), // eslint-disable-line @typescript-eslint/no-explicit-any
    select: (s: any) => (out.selected = s), // eslint-disable-line @typescript-eslint/no-explicit-any
    progress: () => {},
  });
  return { commands, toasts, out, ctx };
}

const defaults = (f: { fields: { id: string; value: unknown }[] }) => Object.fromEntries(f.fields.map((x) => [x.id, x.value]));

describe.skipIf(!bin)("Quantities", () => {
  let engine: ReturnType<typeof startEngine>;
  beforeAll(() => {
    engine = startEngine();
  });
  afterAll(() => engine.stop());

  const report = async (q: ReturnType<typeof loadPlugin>, by: string, prices?: Record<number, [number, string]>, selection: Record<string, number[]> = {}) => {
    const forms: any[] = [(f: any) => ({ ...defaults(f), by, price: !!prices })]; // eslint-disable-line @typescript-eslint/no-explicit-any
    if (prices) forms.push((f: any) => ({ ...defaults(f), ...Object.fromEntries(Object.entries(prices).flatMap(([i, [p, b]]) => [[`p${i}`, p], [`b${i}`, b]])) })); // eslint-disable-line @typescript-eslint/no-explicit-any
    await q.commands["quantities-report"](q.ctx(forms, selection));
    return q.out.shown!;
  };
  const row = (shown: { table?: { rows: (string | number)[][] } }, name: string) => shown.table!.rows.find((r) => r[0] === name)!;

  it("the sample room's numbers are the ones worked out by hand", async () => {
    await engine.run({ cmd: "new" });
    const q = loadPlugin("quantities", engine);
    const t0 = Date.now();
    await q.commands["quantities-sample"](q.ctx());
    expect(q.toasts[0]).toMatch(/^A 4 × 5 m sample room/);

    // by tag: Structure is the slab: 4 x 5 x 0.2 = 4 m3, 2(20 + 4(.2) + 5(.2)) = 43.6 m2
    const tag = await report(q, "Tag");
    expect(tag.table!.columns).toEqual(["Tag", "Count", "Area (m²)", "Volume (m³)", "Length (m)", "Price", "Per", "Cost", "Notes"]);
    expect(row(tag, "Structure").slice(0, 5)).toEqual(["Structure", 1, "43.60", "4.000", "36.80"]);
    // four walls: 2 of 4 x .2 x 2.5 = 2 m3 and 2 of .2 x 4.6 x 2.5 = 2.3 m3: 8.6 m3
    expect(row(tag, "Walls").slice(0, 4)).toEqual(["Walls", 4, "96.88", "8.600"]);
    // a window is 1.2 x 0.1 x 1.2 = 0.144 m3 and 2(.12 + 1.44 + .12) = 3.36 m2; three of the one component
    expect(row(tag, "Windows").slice(0, 4)).toEqual(["Windows", 3, "10.08", "0.432"]);
    // the rug is one face, 2 x 1.5 = 3 m2: listed, no volume, and it says why
    expect(row(tag, "Furnishing").slice(0, 4)).toEqual(["Furnishing", 1, "3.00", "—"]);
    expect(row(tag, "Furnishing")[8]).toBe("not solid");
    // the total is the objects counted once
    const total = row(tag, "Total");
    expect(total[1]).toBe(1 + 4 + 3 + 1);
    expect(total[3]).toBe("13.032"); // 4 + 8.6 + .432
    expect(total[8]).toBe("1 object not solid");
    expect(tag.text).toMatch(/1 object is not solid/);

    // by material: the slab's top is the floor, 4 x 5 = 20 m2 of tile
    const mat = await report(q, "Material");
    // (the slab is painted in two materials, so its volume is not split between them: left out, and said)
    expect(row(mat, "Floor tile").slice(0, 4)).toEqual(["Floor tile", 1, "20.00", "—"]);
    expect(row(mat, "Floor tile")[8]).toBe("1 with several materials, volume not split");
    expect(row(mat, "Wall paint")[2]).toBe("96.88");
    expect(row(mat, "Rug")[3]).toBe("—");

    // by component: three Windows, and the groups under "(not a component)", last
    const comp = await report(q, "Component");
    expect(row(comp, "Window").slice(0, 4)).toEqual(["Window", 3, "10.08", "0.432"]);
    expect(comp.table!.rows.at(-2)![0]).toBe("(not a component)");

    // by top-level group: each wall is its own
    const top = await report(q, "Top-level group");
    expect(row(top, "South wall").slice(0, 4)).toEqual(["South wall", 1, "22.60", "2.000"]);
    expect(row(top, "West wall")[3]).toBe("2.300");
    // measured, formatted and shown in far less than the plugin's limit
    expect(Date.now() - t0).toBeLessThan(10000);
  });

  it("prices a row per area, volume, length or each, and keeps them in the model", async () => {
    const q = loadPlugin("quantities", engine);
    // by material: rows are sorted by name: Concrete? no: only painted ones: Default, Floor tile, Glass, Rug, Wall paint
    const first = await report(q, "Material");
    const names = first.table!.rows.map((r) => r[0]);
    const at = (n: string) => names.indexOf(n); // the prices form lists the biggest rows first, so go by its own order
    expect(at("Floor tile")).toBeGreaterThanOrEqual(0);
    // ask for prices; the form lists the rows biggest area first
    const forms: any[] = [(f: any) => ({ ...defaults(f), by: "Material", price: true })]; // eslint-disable-line @typescript-eslint/no-explicit-any
    let seen: string[] = [];
    forms.push((f: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
      seen = f.fields.filter((x: any) => x.section).map((x: any) => x.section); // eslint-disable-line @typescript-eslint/no-explicit-any
      const give: Record<string, unknown> = {};
      seen.forEach((n, i) => {
        if (n === "Floor tile") Object.assign(give, { [`p${i}`]: 45, [`b${i}`]: "per m²" }); // 20 m2 x 45 = 900
        if (n === "Wall paint") Object.assign(give, { [`p${i}`]: 4, [`b${i}`]: "per m²" }); // 96.88 x 4 = 387.52
        if (n === "Glass") Object.assign(give, { [`p${i}`]: 300, [`b${i}`]: "each" }); // three windows x 300
        if (n === "Rug") Object.assign(give, { [`p${i}`]: 10, [`b${i}`]: "per m³" }); // no volume: no cost
      });
      return { ...defaults(f), ...give };
    });
    await q.commands["quantities-report"](q.ctx(forms));
    const shown = q.out.shown!;
    expect(seen[0]).toBe("Wall paint"); // the biggest first
    expect(row(shown, "Floor tile").slice(5, 8)).toEqual(["45", "per m²", "900.00"]);
    expect(row(shown, "Wall paint").slice(5, 8)).toEqual(["4", "per m²", "387.52"]);
    expect(row(shown, "Rug").slice(5, 8)).toEqual(["10", "per m³", "—"]); // never a cost from a volume that isn't there
    expect(row(shown, "Total")[7]).toBe("2187.52"); // 900 + 387.52 + 900
    // kept in the model: one click next time, no forms at all, prices and all
    const stored = JSON.parse((await engine.run({ cmd: "plugin_data", plugin: "quantities" })).value);
    expect(stored.by).toBe("material");
    expect(stored.prices.material["Floor tile"]).toEqual([45, "area"]);
    const again = loadPlugin("quantities", engine);
    await again.commands["quantities-again"](again.ctx());
    expect(row(again.out.shown!, "Total")[7]).toBe("2187.52");
    expect(again.out.shown!.title).toBe("Quantities by material");
  });

  it("ignores prices in the model that are not real numbers, and names that are prototype keys", async () => {
    await engine.run({ cmd: "new" });
    const q = loadPlugin("quantities", engine);
    await q.commands["quantities-sample"](q.ctx());
    const bad = '{"v":1,"by":"tag","prices":{"tag":{"Structure":["abc","area"],"Walls":[null,"area"],"Windows":[1e999,"area"],"__proto__":[5,"area"],"constructor":[5,"area"]}}}';
    await engine.run({ cmd: "plugin_data", plugin: "quantities", value: bad });
    const again = loadPlugin("quantities", engine);
    await again.commands["quantities-again"](again.ctx());
    const shown = again.out.shown!;
    expect(JSON.stringify(shown.table)).not.toMatch(/NaN|Infinity/);
    expect(row(shown, "Structure")[5]).toBe("");
    expect(row(shown, "Walls")[5]).toBe("");
  });

  it("measures the selection only, and says so", async () => {
    const q = loadPlugin("quantities", engine);
    const info = await engine.run({ cmd: "info" });
    const south = info.groups.find((g: { name: string }) => g.name === "South wall").id;
    const shown = await report(q, "Tag", undefined, { groups: [south] });
    expect(shown.text).toMatch(/^The selection, by tag: 1 object/);
    expect(shown.table!.rows).toHaveLength(2); // Walls, and the total
    expect(row(shown, "Walls").slice(0, 4)).toEqual(["Walls", 1, "22.60", "2.000"]);
  });

  it("is quick on a big model, and a non-solid never gets a volume", async () => {
    await engine.run({ cmd: "new" });
    const q = loadPlugin("quantities", engine);
    // 400 boards, each its own group, one open box
    const n = 400;
    for (let i = 0; i < n; i++) {
      const x = (i % 20) * 1.5, y = Math.floor(i / 20) * 1.5;
      await engine.run({ cmd: "begin_group", name: `Block ${i}` });
      const [x1, y1] = [x + 1, y + 1];
      const faces = [
        [[x, y, 0], [x, y1, 0], [x1, y1, 0], [x1, y, 0]], [[x, y, 1], [x1, y, 1], [x1, y1, 1], [x, y1, 1]],
        [[x, y, 0], [x1, y, 0], [x1, y, 1], [x, y, 1]], [[x, y1, 0], [x, y1, 1], [x1, y1, 1], [x1, y1, 0]],
        [[x, y, 0], [x, y, 1], [x, y1, 1], [x, y1, 0]], [[x1, y, 0], [x1, y1, 0], [x1, y1, 1], [x1, y, 1]],
      ];
      await engine.run({ cmd: "polygons", exact: true, items: i === 0 ? faces.slice(0, 5) : faces });
      await engine.run({ cmd: "end_group" });
    }
    const t0 = Date.now();
    const shown = await report(q, "Top-level group");
    const ms = Date.now() - t0;
    console.log(`quantities: ${n} groups measured and tabled in ${ms} ms`);
    expect(ms).toBeLessThan(5000);
    expect(row(shown, "Block 0")[3]).toBe("—");
    expect(row(shown, "Block 0")[8]).toBe("not solid");
    expect(row(shown, "Block 1")[3]).toBe("1.000");
    expect(row(shown, "Total")[3]).toBe("399.000");
  });
});
