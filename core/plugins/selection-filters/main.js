// Selection filters: narrow the current selection, or select everything of a kind. Each filter is a command of its own,
// so it can sit on the tool bar or take a shortcut where the app allows it.
//
//   Keep only edges / faces / groups / components     what is selected now, or all of that kind if nothing is
//   Keep only a tag… / a material…                    what is on the tag, or painted with the material
//   Select all of the same component / material      everything like what is selected
//   Invert the selection                              what is not selected, in the open group
//   Select connected                                  everything touching what is selected
//   Select by size…                                   faces under or over an area, edges shorter or longer
//
// Selecting only highlights things: it never changes the model, so it is not an undo step. The lists come from the
// read-only `entities` command (what is in the open group) and the selection is set with ctx.select.

const KINDS = ["faces", "edges", "groups", "instances"];
const MAX_SEEDS = 400;
const NONE = "(none)";

const keep = (kind, label) => async (ctx) => {
  const have = (ctx.selection && ctx.selection[kind]) || [];
  let ids = have;
  let from = "selected";
  if (!have.length && !hasAny(ctx.selection)) {
    const e = await entities(ctx, [kind]);
    if (!e) return;
    ids = e[kind].map((x) => x.id);
    from = "in the open group";
  }
  if (!ids.length) return ctx.toast(`No ${label} in the selection.`);
  ctx.select(only(kind, ids));
  ctx.toast(from === "selected" ? `${count(ids.length, label)} kept (of ${total(ctx.selection)} selected).` : `${count(ids.length, label)} selected.`);
};
sketchcraft.command("keep-edges", keep("edges", "edges"));
sketchcraft.command("keep-faces", keep("faces", "faces"));
sketchcraft.command("keep-groups", keep("groups", "groups"));
sketchcraft.command("keep-components", keep("instances", "components"));

sketchcraft.command("keep-tag", async (ctx) => {
  const info = await ctx.run({ cmd: "info" });
  const tags = Object.keys((info && info.tags) || {}).sort();
  if (!tags.length) return ctx.toast("There are no tags in this model.");
  const a = await ctx.ask({
    title: "Keep only a tag",
    text: hasAny(ctx.selection) ? "Keeps what is selected and on this tag." : "Selects everything in the open group on this tag.",
    ok: "Select",
    fields: [{ id: "tag", label: "Tag", type: "choice", options: [...tags, "Untagged"], value: tags[0] }],
  });
  if (!a) return;
  const want = a.tag === "Untagged" ? null : a.tag;
  const e = await entities(ctx, KINDS);
  if (!e) return;
  const on = (x) => (x.tag || null) === want;
  const inSel = scope(ctx.selection, e);
  const out = {
    faces: inSel.faces.filter(on).map((x) => x.id),
    edges: [], // an edge has no tag of its own
    groups: inSel.groups.filter(on).map((x) => x.id),
    instances: inSel.instances.filter(on).map((x) => x.id),
  };
  finish(ctx, out, `on the tag ${a.tag}`);
});

sketchcraft.command("keep-material", async (ctx) => {
  const e = await entities(ctx, ["faces"]);
  if (!e) return;
  const inSel = scope(ctx.selection, e);
  const names = [...new Set(inSel.faces.map((f) => f.material).filter(Boolean))].sort();
  if (!names.length) return ctx.toast("No face here has a material yet.");
  const a = await ctx.ask({
    title: "Keep only a material",
    text: hasAny(ctx.selection) ? "Keeps the selected faces painted with this material." : "Selects the faces painted with this material in the open group.",
    ok: "Select",
    fields: [{ id: "material", label: "Material", type: "choice", options: [...names, NONE], value: names[0], hint: `${NONE} means faces with no material` }],
  });
  if (!a) return;
  const want = a.material === NONE ? null : a.material;
  finish(ctx, only("faces", inSel.faces.filter((f) => (f.material || null) === want).map((f) => f.id)), `with the material ${a.material}`);
});

sketchcraft.command("same-component", async (ctx) => {
  const picked = (ctx.selection && ctx.selection.instances) || [];
  if (!picked.length) return ctx.toast("Select a component first, then Select all of the same component.");
  const e = await entities(ctx, ["instances"]);
  if (!e) return;
  const defs = new Set(e.instances.filter((i) => picked.includes(i.id)).map((i) => i.component));
  if (!defs.size) return ctx.toast("That component is not in the open group.");
  const ids = e.instances.filter((i) => defs.has(i.component)).map((i) => i.id);
  ctx.select(only("instances", ids));
  ctx.toast(`${count(ids.length, "components")} of the same kind selected.`);
});

sketchcraft.command("same-material", async (ctx) => {
  const picked = (ctx.selection && ctx.selection.faces) || [];
  if (!picked.length) return ctx.toast("Select a face first, then Select all faces with this material.");
  const e = await entities(ctx, ["faces"]);
  if (!e) return;
  const mats = new Set(e.faces.filter((f) => picked.includes(f.id)).map((f) => f.material || null));
  const ids = e.faces.filter((f) => mats.has(f.material || null)).map((f) => f.id);
  ctx.select(only("faces", ids));
  ctx.toast(`${count(ids.length, "faces")} with ${mats.size === 1 ? (mats.has(null) ? "no material" : "this material") : "these materials"} selected.`);
});

sketchcraft.command("invert", async (ctx) => {
  const sel = ctx.selection || {};
  // the kinds being worked with: what is selected now, or everything when nothing is
  const kinds = KINDS.filter((k) => (sel[k] || []).length);
  const use = kinds.length ? kinds : KINDS;
  const e = await entities(ctx, use);
  if (!e) return;
  const out = { faces: [], edges: [], groups: [], instances: [] };
  for (const k of use) {
    const has = new Set(sel[k] || []);
    out[k] = e[k].map((x) => x.id).filter((id) => !has.has(id));
  }
  const n = total(out);
  if (!n) return ctx.toast("Nothing is left once the selection is inverted.");
  ctx.select(out);
  ctx.toast(`Inverted: ${n} ${n === 1 ? "thing" : "things"} selected.`);
});

sketchcraft.command("select-connected", async (ctx) => {
  const sel = ctx.selection || {};
  const seeds = [...(sel.faces || []), ...(sel.edges || [])];
  if (!seeds.length) return ctx.toast("Select a face or an edge first; everything connected to it is then selected.");
  const faces = new Set(sel.faces || []);
  const edges = new Set(sel.edges || []);
  let runs = 0;
  for (const id of seeds) {
    if (faces.has(id) && edges.has(id)) continue;
    // seeds already reached by an earlier run need no run of their own
    if (runs && (reached.faces.has(id) || reached.edges.has(id))) continue;
    if (++runs > MAX_SEEDS) return ctx.toast(`More than ${MAX_SEEDS} separate pieces are selected; select fewer.`);
    const r = await ctx.run({ cmd: "connected", id, all: true });
    if (!r.ok) continue;
    for (const f of r.faces || []) (faces.add(f), reached.faces.add(f));
    for (const x of r.edges || []) (edges.add(x), reached.edges.add(x));
  }
  const out = { faces: [...faces], edges: [...edges], groups: [], instances: [] };
  ctx.select(out);
  ctx.toast(`${total(out)} connected ${total(out) === 1 ? "thing" : "things"} selected.`);
});
const reached = { faces: new Set(), edges: new Set() };

sketchcraft.command("select-by-size", async (ctx) => {
  const fmt = lengthFormatter(ctx.units);
  const a = await ctx.ask({
    title: "Select by size",
    text: hasAny(ctx.selection) ? "Looks only in the current selection." : "Looks at everything in the open group.",
    ok: "Select",
    fields: [
      { id: "what", label: "Select", type: "choice", options: ["Faces", "Edges"], value: "Faces" },
      { id: "which", label: "That are", type: "choice", options: ["Smaller than", "Larger than"], value: "Smaller than" },
      { id: "area", label: "Face area (m²)", type: "number", value: 0.5, min: 0, max: 1e9, hint: "Used for faces" },
      { id: "length", label: "Edge length", type: "length", value: 0.5, min: 0, max: 1e6, hint: "Used for edges" },
    ],
  });
  if (!a) return;
  const faces = a.what === "Faces";
  const e = await entities(ctx, [faces ? "faces" : "edges"]);
  if (!e) return;
  const kind = faces ? "faces" : "edges";
  const inSel = scope(ctx.selection, e);
  const limit = faces ? a.area : a.length;
  const less = a.which === "Smaller than";
  const hits = inSel[kind].filter((x) => (less ? (faces ? x.area : x.length) < limit : (faces ? x.area : x.length) > limit));
  if (!hits.length) return ctx.toast(`No ${kind} ${less ? "smaller" : "larger"} than ${faces ? `${limit} m²` : fmt(limit)}.`);
  ctx.select(only(kind, hits.map((x) => x.id)));
  ctx.toast(`${count(hits.length, kind)} ${less ? "smaller" : "larger"} than ${faces ? `${limit} m²` : fmt(limit)} selected.`);
});

sketchcraft.command("selection-filters-sample", async (ctx) => {
  // something to try the filters on: a post placed three times, two tagged boxes, and painted flat faces of different
  // sizes (a red one, two blues and two with no paint), with some loose edges of different lengths
  const post = await ctx.run({ cmd: "begin_group", name: "Post" });
  const pf = await ctx.run({ cmd: "rect", from: [-0.1, -0.1, 0], to: [0.1, 0.1, 0] });
  if (!post.ok || !pf.ok) return ctx.toast("Couldn't draw the sample.");
  await ctx.run({ cmd: "pushpull", face: pf.face, distance: 1, toward: [0, 0, 1] });
  await ctx.run({ cmd: "end_group" });
  const comp = await ctx.run({ cmd: "make_component", ids: [post.group], name: "Post" });
  await ctx.run({ cmd: "move", ids: [comp.instance], by: [0, -3, 0] });
  for (const x of [1, 2]) await ctx.run({ cmd: "place", component: comp.component, at: [x, -3, 0] });
  const box = async (name, x, tag) => {
    const g = await ctx.run({ cmd: "begin_group", name });
    const f = await ctx.run({ cmd: "rect", from: [x, 0, 0], to: [x + 2, 2, 0] });
    await ctx.run({ cmd: "pushpull", face: f.face, distance: 2, toward: [0, 0, 1] });
    await ctx.run({ cmd: "end_group" });
    await ctx.run({ cmd: "tag", ids: [g.group], tag });
  };
  await box("Shed", 0, "Walls");
  await box("Slab", 3, "Floors");
  const flat = async (x0, y0, w, d, color, material) => {
    const f = await ctx.run({ cmd: "rect", from: [x0, y0, 0], to: [x0 + w, y0 + d, 0] });
    if (color) await ctx.run({ cmd: "paint", ids: [f.face], color });
  };
  await flat(0, 4, 1, 1, [0.8, 0.2, 0.2], "Red");
  await flat(2, 4, 0.5, 0.5, [0.2, 0.3, 0.8], "Blue");
  await flat(3, 4, 2, 1, [0.2, 0.3, 0.8], "Blue");
  await flat(6, 4, 0.3, 0.3);
  await flat(7, 4, 1.5, 1.5);
  await ctx.run({ cmd: "line", points: [[0, 7, 0], [0.2, 7, 0]] });
  await ctx.run({ cmd: "line", points: [[1, 7, 0], [2.5, 7, 0]] });
  await ctx.run({ cmd: "line", points: [[3, 7, 0], [6, 7, 0]] });
  ctx.toast("Try File › Plugins › Select by size…, Keep only a tag… and the others on this.");
});

// ---- helpers --------------------------------------------------------------------------------------------------------

/** What is in the open group (the engine's `entities`), or null after saying why not. */
async function entities(ctx, kinds) {
  const r = await ctx.run({ cmd: "entities", kinds });
  if (!r.ok) {
    ctx.toast("Couldn't read the model: " + (r.error || ""));
    return null;
  }
  if (r.truncated && r.truncated.length) ctx.toast(`Only the first 100,000 of the ${r.truncated.join(" and ")} were looked at.`);
  for (const k of KINDS) r[k] = r[k] || [];
  return r;
}

/** The entities to filter: those in the current selection, or all of them when nothing is selected. */
function scope(selection, e) {
  if (!hasAny(selection)) return e;
  const out = {};
  for (const k of KINDS) {
    const has = new Set((selection && selection[k]) || []);
    out[k] = (e[k] || []).filter((x) => has.has(x.id));
  }
  return out;
}

function finish(ctx, out, what) {
  const sel = { faces: [], edges: [], groups: [], instances: [], ...out };
  const n = total(sel);
  if (!n) return ctx.toast(`Nothing ${what}.`);
  ctx.select(sel);
  ctx.toast(`${n} ${n === 1 ? "thing" : "things"} ${what} selected.`);
}

const only = (kind, ids) => ({ faces: [], edges: [], groups: [], instances: [], [kind]: ids });
const total = (s) => KINDS.reduce((t, k) => t + ((s && s[k]) || []).length, 0);
const hasAny = (s) => total(s) > 0;
const count = (n, noun) => `${n} ${n === 1 ? noun.replace(/s$/, "") : noun}`;

/** Meters as text in the model's units. */
function lengthFormatter(units) {
  const u = { mm: [1000, "mm", 0], cm: [100, "cm", 1], ft: [3.280839895, "ft", 2], in: [39.37007874, "in", 1], m: [1, "m", 3] }[units] || [1, "m", 3];
  return (m) => `${parseFloat((m * u[0]).toFixed(u[2]))} ${u[1]}`;
}
