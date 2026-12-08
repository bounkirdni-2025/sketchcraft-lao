// Scatter: pick one or more components (a tree, a rock, a grass tuft) and the faces or terrain group to scatter them
// over, and place them at random spots on it. The same seed gives the same result. Spots keep a minimum spacing, can
// skip faces with a material or tag, and the plants can turn a random way, change size and lean with the ground.
// They are component instances (change one and they all change), grouped together, and the run is one Undo step.
//
// A second command, "Scatter: sample hill", draws a hill from contours, a tree and a path across it to try it on.

const MAX_PLACED = 5000; // the most one run asks for; the engine's place_many takes no more

sketchcraft.command("scatter", async (ctx) => {
  const sel = ctx.selection || {};
  const picked = sel.instances || [];
  if (!picked.length) return ctx.toast("Select the component (a tree, a rock) to scatter, plus the faces or terrain to scatter it on.");
  if (!(sel.groups || []).length && !(sel.faces || []).length) return ctx.toast("Select the faces or the terrain group to scatter on, along with the component.");

  const info = await ctx.run({ cmd: "info" });
  const byId = new Map((info.instances || []).map((i) => [i.id, i]));
  const comps = [...new Set(picked.map((id) => byId.get(id)).filter(Boolean).map((i) => i.component))];
  if (!comps.length) return ctx.toast("Couldn't find the selected components.");

  // the surface: every face of the picked groups, and the picked faces
  const faces = [];
  const seen = new Set();
  const take = (list) => {
    for (const f of list) if (!seen.has(f.id) && f.outer && f.outer.length >= 3) (seen.add(f.id), faces.push(f));
  };
  for (const g of sel.groups || []) {
    const r = await ctx.run({ cmd: "faces", group: g, outlines: true });
    if (r.ok) take(r.faces);
  }
  if ((sel.faces || []).length) {
    const want = new Set(sel.faces);
    const r = await ctx.run({ cmd: "faces", outlines: true });
    if (r.ok) take(r.faces.filter((f) => want.has(f.id)));
  }
  if (!faces.length) return ctx.toast("Those groups have no faces to scatter on. Select the terrain, or faces.");

  const materials = (info.materials || []).slice(0, 90);
  const tags = Object.keys(info.tags || {}).slice(0, 90);
  const NONE = "(none)";
  let o = {
    mode: "A number",
    count: 100,
    density: 0.5,
    seed: 1,
    spacing: 0,
    spin: true,
    low: 80,
    high: 120,
    lean: false,
    upOnly: true,
    material: NONE,
    tag: NONE,
    original: false,
    name: "Scatter",
  };

  let plan = null;
  for (;;) {
    const a = await ctx.ask({
      title: "Scatter",
      text: `${comps.length === 1 ? "One component" : comps.length + " components"} over ${faces.length} ${faces.length === 1 ? "face" : "faces"}. You'll see how many will be placed before anything is built.`,
      ok: "Next",
      fields: [
        { id: "mode", label: "Place", type: "choice", options: ["A number", "A number per square metre"], value: o.mode, hint: "A number places that many; per square metre works it out from the area", section: "How many" },
        { id: "count", label: "Number", type: "number", value: o.count, min: 1, max: MAX_PLACED, hint: `At most ${MAX_PLACED} in one go` },
        { id: "density", label: "Per square metre", type: "number", value: o.density, min: 0.0001, max: 1000 },
        { id: "seed", label: "Seed", type: "number", value: o.seed, min: 0, max: 999999, hint: "The same seed gives the same layout; change it for another" },
        { id: "spacing", label: "Minimum spacing", type: "length", value: o.spacing, min: 0, max: 1000, hint: "No two are closer than this (0 lets them touch)" },
        { id: "spin", label: "Turn each a random way", type: "check", value: o.spin, section: "Variation" },
        { id: "low", label: "Smallest size (%)", type: "number", value: o.low, min: 1, max: 1000 },
        { id: "high", label: "Largest size (%)", type: "number", value: o.high, min: 1, max: 1000 },
        { id: "lean", label: "Lean to follow the surface", type: "check", value: o.lean, hint: "Off keeps them standing upright" },
        { id: "upOnly", label: "Only faces that look up", type: "check", value: o.upOnly, hint: "Skips walls and undersides", section: "Where" },
        { id: "material", label: "Keep out: material", type: "choice", options: [NONE, ...materials], value: o.material, hint: "Skip faces painted with this" },
        { id: "tag", label: "Keep out: tag", type: "choice", options: [NONE, ...tags], value: o.tag, hint: "Skip faces in groups on this tag" },
        { id: "original", label: "Remove the picked components", type: "check", value: o.original, section: "Result" },
        { id: "name", label: "Group name", type: "text", value: o.name },
      ],
    });
    if (!a) return; // cancelled
    o = { ...o, ...a, count: Math.round(a.count), seed: Math.round(a.seed), name: (a.name || "").trim() || "Scatter" };

    plan = planScatter(faces, comps, o, NONE);
    const lines = [];
    if (plan.error) lines.push(plan.error);
    else {
      lines.push(
        `${plan.spots.length} ${plan.spots.length === 1 ? "copy" : "copies"} on ${fmtArea(plan.area, ctx.units)} of surface` +
          (plan.skipped ? ` (${plan.skipped} ${plan.skipped === 1 ? "face" : "faces"} skipped)` : "") +
          ".",
      );
      if (plan.spots.length < plan.asked) lines.push(`${plan.asked - plan.spots.length} of the ${plan.asked} asked for didn't fit with that spacing.`);
    }
    const b = await ctx.ask({
      title: "Scatter",
      text: lines.join("\n"),
      ok: plan.error ? "Back" : "Build",
      fields: plan.error ? [] : [{ id: "back", label: "Go back and change the settings", type: "check", value: false }],
    });
    if (!b) return;
    if (plan.error || b.back) continue;
    break;
  }

  await ctx.run({ cmd: "begin_group", name: o.name });
  let placed = 0;
  let failure = "";
  for (let k = 0; k < comps.length; k++) {
    const spots = plan.spots.filter((s) => s.comp === k).map(({ at, up, rotate, scale }) => ({ at, up, rotate, scale }));
    if (!spots.length) continue;
    const r = await ctx.run({ cmd: "place_many", component: comps[k], spots, center: true });
    if (r.ok) placed += r.placed;
    else failure = r.error || "";
  }
  await ctx.run({ cmd: "end_group" });
  if (o.original) await ctx.run({ cmd: "delete", ids: picked });
  if (failure) return ctx.toast("Couldn't place some of them: " + failure);
  ctx.toast(`Scattered ${placed} ${placed === 1 ? "copy" : "copies"}.`);
});

sketchcraft.command("scatter-sample", async (ctx) => {
  // a hill from contours, a tree to scatter over it, and a path across it painted a different colour to keep out of
  let ids = [];
  for (const [r, z] of [[14, 0], [10, 1.5], [6, 3], [2.5, 4]]) {
    const ring = [];
    for (let k = 0; k <= 32; k++) ring.push([r * Math.cos((k / 32) * 2 * Math.PI), r * Math.sin((k / 32) * 2 * Math.PI), z]);
    const c = await ctx.run({ cmd: "line", points: ring });
    if (!c.ok) return ctx.toast("Couldn't draw the sample.");
    ids = ids.concat(c.edges || []);
  }
  const t = await ctx.run({ cmd: "terrain_from_contours", ids, spacing: 1.5 });
  if (!t.ok) return ctx.toast("Couldn't make the sample hill: " + (t.error || ""));
  // the faces along the middle strip are the path
  const fs = await ctx.run({ cmd: "faces", group: t.group });
  const strip = (fs.faces || []).filter((f) => Math.abs(f.center[1]) < 1.6).map((f) => f.id);
  if (strip.length) await ctx.run({ cmd: "paint", ids: strip, color: [0.62, 0.5, 0.36] });
  // a tree: a trunk and a crown
  const g = await ctx.run({ cmd: "begin_group", name: "Tree" });
  const trunk = await ctx.run({ cmd: "rect", from: [-0.15, -0.15, 0], to: [0.15, 0.15, 0] });
  if (trunk.ok) await ctx.run({ cmd: "pushpull", face: trunk.face, distance: 1.2 });
  const crown = await ctx.run({ cmd: "rect", from: [-0.7, -0.7, 1.2], to: [0.7, 0.7, 1.2] });
  if (crown.ok) await ctx.run({ cmd: "pushpull", face: crown.face, distance: 1.6 });
  await ctx.run({ cmd: "end_group" });
  if (!g.ok) return ctx.toast("Couldn't draw the sample tree.");
  const c = await ctx.run({ cmd: "make_component", ids: [g.group], name: "Tree" });
  if (c.ok) await ctx.run({ cmd: "move", ids: [c.instance], by: [-20, 0, 0] });
  ctx.toast("Click the tree, Shift+click the hill, then File › Plugins › Scatter…");
});

// ---- the working-out (plain functions, no engine) -----------------------------------------------------------------

/** The most corners a face may have to be scattered on (ear clipping is slow past this). */
const MAX_CORNERS = 400;

/**
 * Where the copies go: { spots: [{ at, up, rotate, scale, comp }], asked, area, skipped } or { error }.
 * `faces` are the engine's faces with their outlines; `comps` is the list of components to choose among.
 */
function planScatter(faces, comps, o, NONE) {
  const usable = [];
  let skipped = 0;
  let tooBig = 0;
  for (const f of faces) {
    const n = f.normal || [0, 0, 1];
    if ((f.outer || []).length > MAX_CORNERS) tooBig++;
    else if (o.upOnly && n[2] < 0.05) skipped++;
    else if (o.material !== NONE && f.material === o.material) skipped++;
    else if (o.tag !== NONE && f.tag === o.tag) skipped++;
    else usable.push(f);
  }
  skipped += tooBig;
  if (!usable.length) return { error: tooBig ? `Those faces have more than ${MAX_CORNERS} corners each, which is too many to scatter on. Split them into smaller faces first.` : "Every face was skipped by those settings: nothing to scatter on." };
  // the triangles of every usable face, with a running total of their areas to pick one by
  const tris = [];
  const cum = [];
  let total = 0;
  let area = 0;
  for (const f of usable) {
    area += f.area || 0;
    for (const t of triangulate(f)) {
      total += t.area;
      tris.push(t);
      cum.push(total);
    }
  }
  if (!(total > 1e-9) || !tris.length) return { error: "Those faces have no area to scatter on." };

  const asked = o.mode === "A number" ? o.count : Math.round(o.density * area);
  if (!(asked >= 1)) return { error: `That works out to ${asked < 0.5 ? "less than one" : "no"} copy on ${fmtArea(area)}. Try a higher density.` };
  if (asked > MAX_PLACED) return { error: `That would be ${asked} copies; the most in one go is ${MAX_PLACED}. Try fewer, or a lower density.` };
  if (!(o.high >= o.low)) return { error: "The largest size must be at least the smallest." };

  const rand = rng(o.seed);
  const cell = o.spacing > 1e-9 ? o.spacing : 0;
  const grid = new Map();
  const key = (i, j, k) => i + "," + j + "," + k;
  const free = (p) => {
    if (!cell) return true;
    const i = Math.floor(p[0] / cell), j = Math.floor(p[1] / cell), k = Math.floor(p[2] / cell);
    for (let a = i - 1; a <= i + 1; a++)
      for (let b = j - 1; b <= j + 1; b++)
        for (let c = k - 1; c <= k + 1; c++) {
          const list = grid.get(key(a, b, c));
          if (list && list.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) < cell - 1e-9)) return false;
        }
    return true;
  };
  const remember = (p) => {
    if (!cell) return;
    const kk = key(Math.floor(p[0] / cell), Math.floor(p[1] / cell), Math.floor(p[2] / cell));
    if (!grid.has(kk)) grid.set(kk, []);
    grid.get(kk).push(p);
  };

  const spots = [];
  const tries = Math.min(asked * 20, 100000);
  for (let n = 0; n < tries && spots.length < asked; n++) {
    // the same draws in the same order every attempt, so a seed always gives the same layout
    const pickT = rand() * total;
    const u = rand();
    const v = rand();
    const comp = Math.min(comps.length - 1, Math.floor(rand() * comps.length));
    const turn = rand() * 360;
    const size = rand();
    const t = tris[lowerBound(cum, pickT)];
    const s = Math.sqrt(u);
    const at = [0, 1, 2].map((i) => t.a[i] * (1 - s) + t.b[i] * s * (1 - v) + t.c[i] * s * v);
    if (t.face.holes.length && inHole(t.face, at)) continue;
    if (!free(at)) continue;
    remember(at);
    spots.push({
      at: at.map((x) => Math.round(x * 1e6) / 1e6),
      up: o.lean ? t.up : undefined,
      rotate: o.spin ? turn : 0,
      scale: (o.low + (o.high - o.low) * size) / 100,
      comp,
    });
  }
  return { spots, asked, area, skipped };
}

/** The triangles of a face: [{ a, b, c, area, up, face }], ear-clipped on the face's plane (its holes are left to the
 * sampling, which throws away a spot that lands in one). */
function triangulate(f) {
  const pts = f.outer;
  const n = norm(f.normal || [0, 0, 1]);
  const ref = Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const ux = norm(cross(ref, n));
  const uy = cross(n, ux);
  const flat = pts.map((p) => [dot(p, ux), dot(p, uy)]);
  const idx = pts.map((_, i) => i);
  const out = [];
  const area2 = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  let guard = idx.length * idx.length + 10;
  while (idx.length > 3 && guard-- > 0) {
    let clipped = false;
    for (let k = 0; k < idx.length; k++) {
      const i0 = idx[(k + idx.length - 1) % idx.length], i1 = idx[k], i2 = idx[(k + 1) % idx.length];
      if (area2(flat[i0], flat[i1], flat[i2]) <= 1e-12) continue; // a reflex or flat corner
      let inside = false;
      for (const j of idx) {
        if (j === i0 || j === i1 || j === i2) continue;
        if (inTri(flat[j], flat[i0], flat[i1], flat[i2])) {
          inside = true;
          break;
        }
      }
      if (inside) continue;
      out.push([i0, i1, i2]);
      idx.splice(k, 1);
      clipped = true;
      break;
    }
    if (!clipped) break; // a degenerate outline: use what is left as a fan below
  }
  if (idx.length >= 3) for (let k = 1; k + 1 < idx.length; k++) out.push([idx[0], idx[k], idx[k + 1]]);
  return out
    .map(([i, j, k]) => {
      const area = Math.abs(area2(flat[i], flat[j], flat[k])) / 2;
      return { a: pts[i], b: pts[j], c: pts[k], area, up: n, face: { holes: (f.inner || []).map((h) => ({ pts: h, flat: h.map((p) => [dot(p, ux), dot(p, uy)]) })), ux, uy } };
    })
    .filter((t) => t.area > 1e-12);
}

const inTri = (p, a, b, c) => {
  const s = (p1, p2, p3) => (p1[0] - p3[0]) * (p2[1] - p3[1]) - (p2[0] - p3[0]) * (p1[1] - p3[1]);
  const d1 = s(p, a, b), d2 = s(p, b, c), d3 = s(p, c, a);
  return !((d1 < -1e-12 || d2 < -1e-12 || d3 < -1e-12) && (d1 > 1e-12 || d2 > 1e-12 || d3 > 1e-12)) && !(Math.abs(d1) < 1e-12 && Math.abs(d2) < 1e-12);
};

/** Is this point (on the face's plane) inside one of the face's holes? */
function inHole(face, p) {
  const q = [dot(p, face.ux), dot(p, face.uy)];
  return face.holes.some((h) => {
    let inside = false;
    for (let i = 0, j = h.flat.length - 1; i < h.flat.length; j = i++) {
      const a = h.flat[i], b = h.flat[j];
      if (a[1] > q[1] !== b[1] > q[1] && q[0] < ((b[0] - a[0]) * (q[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
    return inside;
  });
}

/** The first index whose running total reaches x. */
function lowerBound(cum, x) {
  let lo = 0, hi = cum.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** A small seeded random number generator (mulberry32): the same seed always gives the same run of numbers. */
function rng(seed) {
  let a = (Math.round(seed) >>> 0) + 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Square metres as text (in square feet for a model in feet or inches). */
function fmtArea(m2, units) {
  const sq = units === "ft" || units === "in" ? [10.7639104, "ft²"] : [1, "m²"];
  const v = m2 * sq[0];
  return `${parseFloat(v.toFixed(v < 10 ? 2 : 1))} ${sq[1]}`;
}
