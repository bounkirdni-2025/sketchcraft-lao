// Quantities: a SketchCraft plugin. What is in the model, as a table you can copy or save as CSV.
//
// Quantities: report… asks what to measure (the selection, or the whole model) and how to group: by tag, material,
// component or top-level group. Each row has a count, the face area, the volume of the solids, the length of the
// edges, and a cost from a unit price you type for the row (per area, per volume, per length or each). Hidden things
// are left out. The groupings and prices are kept in the model (plugin_data), so Quantities: report again is one click.
//
// Face area is every face of an object: the top, the bottom and the edges of a slab all count. To get one surface (the
// floor to tile), paint just that face and group by material. A volume is only ever given for a closed solid: an open
// surface or a single face shows "—" and "not solid", never a guessed number.

const PLUGIN = "quantities";
const BY = { Tag: "tag", Material: "material", Component: "component", "Top-level group": "top" };
const BY_LABEL = { tag: "Tag", material: "Material", component: "Component", top: "Top-level group" };
const MAX_PRICED = 24; // rows the prices form lists
const FT = 0.3048;

const unitsFor = (u) => {
  const imp = u === "ft" || u === "in";
  return imp
    ? { k: 1 / FT, len: "ft", area: "ft²", vol: "ft³" }
    : { k: 1, len: "m", area: "m²", vol: "m³" };
};

const UNPAINTED = "Default (unpainted)";

/** How each object adds to a row, for one way of grouping: [{ key, area, length, solid, mixed }] */
function shares(o, by) {
  const mats = Object.entries(o.materials || {});
  if (by === "tag") return [{ key: o.tag || "(untagged)", area: o.area, length: o.edge_length }];
  if (by === "component") return [{ key: o.kind === "component" ? o.component || o.name : "(not a component)", area: o.area, length: o.edge_length }];
  if (by === "top") return [{ key: o.top || "(none)", area: o.area, length: o.edge_length }];
  // material: the area splits by material; the edges go with the material that has most of the object's area
  if (!mats.length) return [{ key: "(no faces)", area: 0, length: o.edge_length }];
  const main = mats.reduce((a, b) => (b[1] > a[1] ? b : a))[0];
  return mats.map(([m, a]) => ({ key: m === "" ? UNPAINTED : m, area: a, length: m === main ? o.edge_length : 0, split: mats.length > 1 }));
}

/** The rows: a Map of name -> totals, from the engine's objects. */
function group(objects, by) {
  const rows = new Map();
  for (const o of objects) {
    for (const s of shares(o, by)) {
      const r = rows.get(s.key) ?? { name: s.key, count: 0, area: 0, length: 0, volume: 0, solids: 0, notSolid: 0, mixed: 0 };
      r.count += 1;
      r.area += s.area;
      r.length += s.length;
      if (!o.solid) r.notSolid += 1;
      else if (s.split) r.mixed += 1; // a solid painted in several materials: its volume can't be told apart
      else (r.volume += o.volume), (r.solids += 1);
      rows.set(s.key, r);
    }
  }
  return [...rows.values()].sort((a, b) => {
    const pa = a.name.startsWith("("), pb = b.name.startsWith("(");
    return pa !== pb ? (pa ? 1 : -1) : a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
  });
}

const noteFor = (r) => {
  const out = [];
  if (r.notSolid) out.push(r.solids ? `${r.notSolid} not solid, left out of the volume` : "not solid");
  if (r.mixed) out.push(`${r.mixed} with several materials, volume not split`);
  return out.join("; ");
};

const num = (x, d) => (Math.round(x * 10 ** d) / 10 ** d).toFixed(d);

function basisName(b, u) {
  return { area: `per ${u.area}`, volume: `per ${u.vol}`, length: `per ${u.len}`, each: "each" }[b];
}
const BASES = ["area", "volume", "length", "each"];

/** One row as a table line. `price` is [amount, basis] or undefined. */
function line(r, price, u) {
  const area = r.area * u.k * u.k, vol = r.volume * u.k ** 3, len = r.length * u.k;
  const hasVol = r.solids > 0;
  let cost = "";
  let per = "";
  let amount = "";
  if (price && price[0] > 0) {
    amount = String(price[0]);
    per = basisName(price[1], u);
    const base = { area, volume: hasVol ? vol : null, length: len, each: r.count }[price[1]];
    cost = base == null ? "—" : num(price[0] * base, 2);
  }
  return {
    cells: [r.name, r.count, num(area, 2), hasVol ? num(vol, 3) : "—", num(len, 2), amount, per, cost, noteFor(r)],
    cost: cost === "" || cost === "—" ? 0 : +cost,
    priced: cost !== "" && cost !== "—",
  };
}

function table(rows, prices, u, by, total) {
  const label = BY_LABEL[by];
  const columns = [label, "Count", `Area (${u.area})`, `Volume (${u.vol})`, `Length (${u.len})`, "Price", "Per", "Cost", "Notes"];
  const lines = rows.map((r) => line(r, prices[r.name], u));
  const sum = (i) => rows.reduce((t, r) => t + [0, r.count, r.area * u.k * u.k, r.volume * u.k ** 3, r.length * u.k][i], 0);
  const anySolid = rows.some((r) => r.solids > 0);
  const any = lines.some((l) => l.priced);
  const notSolid = total.notSolid;
  const totalRow = ["Total", total.objects, num(sum(2), 2), anySolid ? num(sum(3), 3) : "—", num(sum(4), 2), "", "", any ? num(lines.reduce((t, l) => t + l.cost, 0), 2) : "", notSolid ? `${notSolid} object${notSolid === 1 ? "" : "s"} not solid` : ""];
  return { columns, rows: [...lines.map((l) => l.cells), totalRow] };
}

// ---- what the model keeps -----------------------------------------------------------------------------------------

/** Prices read back from the model: only [finite amount above 0, a known basis] pairs, in objects with no prototype so a row
 * named `__proto__` or `constructor` is only a name. */
function cleanPrices(raw) {
  const out = Object.create(null);
  if (!raw || typeof raw !== "object") return out;
  for (const by of Object.keys(raw)) {
    const rows = raw[by];
    if (!rows || typeof rows !== "object") continue;
    const kept = Object.create(null);
    for (const name of Object.keys(rows)) {
      const p = rows[name];
      if (Array.isArray(p) && typeof p[0] === "number" && Number.isFinite(p[0]) && p[0] > 0 && BASES.includes(p[1])) kept[name] = [p[0], p[1]];
    }
    out[by] = kept;
  }
  return out;
}

async function loadSettings(ctx) {
  const r = await ctx.run({ cmd: "plugin_data", plugin: PLUGIN });
  try {
    const s = JSON.parse((r && r.value) || "{}");
    return { by: BY_LABEL[s.by] ? s.by : "tag", prices: cleanPrices(s.prices) };
  } catch (e) {
    return { by: "tag", prices: {} };
  }
}
async function saveSettings(ctx, s, before) {
  const text = JSON.stringify({ v: 1, by: s.by, prices: s.prices });
  if (text !== before) await ctx.run({ cmd: "plugin_data", plugin: PLUGIN, value: text });
}
const hasPrices = (s) => Object.values(s.prices).some((p) => p && Object.keys(p).length);

// ---- the report ---------------------------------------------------------------------------------------------------

async function measure(ctx, useSelection) {
  const ids = useSelection ? [...ctx.selection.groups, ...ctx.selection.instances] : [];
  const r = await ctx.run({ cmd: "quantities", ids });
  if (!r || r.ok === false) throw new Error((r && r.error) || "could not measure the model");
  return r;
}

function report(ctx, reply, s, useSelection) {
  const u = unitsFor(ctx.units);
  const objects = reply.objects || [];
  if (!objects.length) {
    ctx.show({ title: "Quantities", text: useSelection ? "Nothing measurable in the selection. Select groups or components, or measure the whole model." : "Nothing to measure yet: the model has no visible faces or edges." });
    return;
  }
  const rows = group(objects, s.by);
  const prices = s.prices[s.by] || {};
  const notSolid = objects.filter((o) => !o.solid).length;
  const tbl = table(rows, prices, u, s.by, { objects: objects.length, notSolid });
  const notes = [
    `${useSelection ? "The selection" : "The whole model"}, by ${BY_LABEL[s.by].toLowerCase()}: ${objects.length} object${objects.length === 1 ? "" : "s"} in ${rows.length} row${rows.length === 1 ? "" : "s"}. Hidden things are left out.`,
    "Area is every face of an object (a slab's top, bottom and edges). To get one surface, paint just that face and group by material.",
  ];
  if (notSolid) notes.push(`${notSolid} object${notSolid === 1 ? " is" : "s are"} not solid (open surfaces or lines), so they show — for volume rather than a wrong number.`);
  if (s.by === "material") notes.push("Edge lengths are counted under the material that covers most of each object. A solid painted in several materials has its volume left out.");
  if (reply.truncated) notes.push(`Only the first ${objects.length} objects are measured (${reply.truncated} more were left out).`);
  ctx.show({ title: `Quantities by ${BY_LABEL[s.by].toLowerCase()}`, text: notes.join("\n"), table: tbl });
}

/** The prices form: a price and a basis per row (the biggest rows if there are many). */
async function askPrices(ctx, rows, s, u) {
  const prices = s.prices[s.by] || {};
  const shown = [...rows].sort((a, b) => b.area - a.area).slice(0, MAX_PRICED);
  const labels = Object.fromEntries(BASES.map((b) => [basisName(b, u), b]));
  const fields = [];
  shown.forEach((r, i) => {
    const p = prices[r.name];
    fields.push({ id: `p${i}`, label: "Price", type: "number", value: p ? p[0] : 0, min: 0, section: r.name });
    fields.push({ id: `b${i}`, label: "per", type: "choice", options: BASES.map((b) => basisName(b, u)), value: basisName(p ? p[1] : s.by === "component" ? "each" : "area", u) });
  });
  const a = await ctx.ask({
    title: "Quantities: prices",
    text: `A unit price for each row (leave 0 for none), and what it is per.${rows.length > shown.length ? ` The ${shown.length} biggest of ${rows.length} rows are listed.` : ""}`,
    ok: "Report",
    fields,
  });
  if (!a) return null;
  const next = Object.assign(Object.create(null), prices);
  shown.forEach((r, i) => {
    const price = parseFloat(a[`p${i}`]);
    const basis = labels[a[`b${i}`]] || "area";
    if (price > 0) next[r.name] = [price, basis];
    else delete next[r.name];
  });
  return next;
}

sketchcraft.command("quantities-report", async (ctx) => {
  const before = await loadSettings(ctx);
  const raw = (await ctx.run({ cmd: "plugin_data", plugin: PLUGIN })).value || "";
  const picked = ctx.selection.groups.length + ctx.selection.instances.length;
  const scopes = picked ? [`Selection (${picked})`, "Whole model"] : ["Whole model"];
  const a = await ctx.ask({
    title: "Quantities: report",
    text: "Counts and measures what is in the model. The grouping and prices are kept in the model.",
    ok: "Report",
    fields: [
      { id: "scope", label: "Measure", type: "choice", options: scopes, value: scopes[0] },
      { id: "by", label: "Group by", type: "choice", options: Object.keys(BY), value: BY_LABEL[before.by] },
      { id: "price", label: "Type or change unit prices", type: "check", value: !hasPrices(before), hint: "A price per row, per area, volume, length or each, for a cost column" },
    ],
  });
  if (!a) return;
  const s = { by: BY[a.by] || "tag", prices: before.prices };
  const useSelection = picked > 0 && String(a.scope).startsWith("Selection");
  const reply = await measure(ctx, useSelection);
  const objects = reply.objects || [];
  if (a.price && objects.length) {
    const next = await askPrices(ctx, group(objects, s.by), s, unitsFor(ctx.units));
    if (!next) return;
    s.prices = { ...s.prices, [s.by]: next };
  }
  await saveSettings(ctx, s, raw);
  report(ctx, reply, s, useSelection);
});

sketchcraft.command("quantities-again", async (ctx) => {
  const s = await loadSettings(ctx);
  const picked = ctx.selection.groups.length + ctx.selection.instances.length > 0;
  report(ctx, await measure(ctx, picked), s, picked);
});

// ---- the sample room ----------------------------------------------------------------------------------------------

sketchcraft.command("quantities-sample", async (ctx) => {
  const run = async (c) => {
    const r = await ctx.run(c);
    if (!r || r.ok === false) throw new Error((r && r.error) || `${c.cmd} failed`);
    return r;
  };
  const box = async (name, a, b) => {
    const [x0, y0, z0] = a, [x1, y1, z1] = b;
    const g = await run({ cmd: "begin_group", name });
    await run({
      cmd: "polygons",
      exact: true,
      items: [
        [[x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]],
        [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]],
        [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]],
        [[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]],
        [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]],
        [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]],
      ],
    });
    await run({ cmd: "end_group" });
    return g.group;
  };
  for (const [name, color] of [["Floor tile", [0.72, 0.65, 0.54]], ["Wall paint", [0.91, 0.89, 0.83]], ["Glass", [0.61, 0.78, 0.85]], ["Rug", [0.63, 0.29, 0.23]]]) await run({ cmd: "material", name, color, roughness: 0.7 });

  // a 4 × 5 m room: a 0.2 m slab, walls 0.2 m thick and 2.5 m high on it
  const slab = await box("Floor slab", [0, 0, -0.2], [4, 5, 0]);
  const top = (await run({ cmd: "faces", group: slab, facing: [0, 0, 1] })).faces.map((f) => f.id);
  await run({ cmd: "paint", ids: top, material: "Floor tile" });
  const walls = [
    await box("South wall", [0, 0, 0], [4, 0.2, 2.5]),
    await box("North wall", [0, 4.8, 0], [4, 5, 2.5]),
    await box("West wall", [0, 0.2, 0], [0.2, 4.8, 2.5]),
    await box("East wall", [3.8, 0.2, 0], [4, 4.8, 2.5]),
  ];
  await run({ cmd: "paint", ids: walls, material: "Wall paint" });
  await run({ cmd: "tag", ids: [slab], tag: "Structure" });
  await run({ cmd: "tag", ids: walls, tag: "Walls" });

  // three windows: one component, placed three times, on the outside of the walls
  const win = await box("Window", [0.5, -0.1, 0.9], [1.7, 0, 2.1]);
  await run({ cmd: "paint", ids: [win], material: "Glass" });
  const first = await run({ cmd: "make_component", ids: [win], name: "Window" });
  const second = await run({ cmd: "place", component: "Window", at: [2.3, -0.1, 0.9] });
  const third = await run({ cmd: "place", component: "Window", at: [1.4, 5, 0.9] });
  await run({ cmd: "tag", ids: [first.instance, second.instance, third.instance], tag: "Windows" });

  // a rug: one face, not a solid, so it has an area and no volume
  const rug = await run({ cmd: "begin_group", name: "Rug" });
  await run({ cmd: "polygons", exact: true, items: [[[1, 1.5, 0.001], [3, 1.5, 0.001], [3, 3, 0.001], [1, 3, 0.001]]] });
  await run({ cmd: "end_group" });
  await run({ cmd: "paint", ids: [rug.group], material: "Rug" });
  await run({ cmd: "tag", ids: [rug.group], tag: "Furnishing" });
  ctx.toast("A 4 × 5 m sample room: a slab, four walls, three windows and a rug. Try Quantities: report…");
});
