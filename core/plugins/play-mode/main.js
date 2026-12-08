// Play mode (#413): game pieces for walking a model. Pressing Play takes over the view, which a plugin can't do: the
// app does that when it sees this plugin's "play" command. What is here only makes the pieces, as ordinary groups
// the app finds by name, so they save with the model and need nothing from the plugin to stay:
//
//   a group named "Spawn point" (or "Spawn point 90": the way it faces, degrees from red toward green)
//   a group named "Trigger: <message>"
//
// A spawn point is a small pad; a trigger is a box. Neither is drawn or solid while Play runs.

/** where a picked face is (its middle), else null */
async function pickedFace(ctx) {
  const ids = (ctx.selection && ctx.selection.faces) || [];
  if (!ids.length) return null;
  const r = await ctx.run({ cmd: "faces" });
  if (!r.ok) return null;
  const f = r.faces.find((x) => x.id === ids[0]);
  return f ? f.center : null;
}

/** a flat-bottomed box from (x0, y0, z0) to (x1, y1, z1), as one group with this name */
async function box(ctx, name, [x0, y0, z0], [x1, y1, z1]) {
  const g = await ctx.run({ cmd: "begin_group", name });
  if (!g.ok) return g;
  const f = await ctx.run({ cmd: "polygon", points: [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]] });
  if (f.ok) await ctx.run({ cmd: "pushpull", face: f.face, distance: z1 - z0 });
  await ctx.run({ cmd: "end_group" });
  return f.ok ? g : f;
}

const cleanMessage = (s) => String(s || "").trim().replace(/\s+/g, " ").slice(0, 200);

sketchcraft.command("play", async (ctx) => {
  // the app starts Play itself; this runs only where there is no window to walk in
  ctx.toast("Play needs the SketchCraft window: pick Play from the Plugins menu there.");
});

sketchcraft.command("place-spawn", async (ctx) => {
  const at = (await pickedFace(ctx)) || [0, 0, 0];
  const a = await ctx.ask({
    title: "Spawn point",
    text: "Play starts you here, standing on this spot. Pick a face first to use its middle.",
    ok: "Place",
    fields: [
      { id: "x", section: "Where (the feet)", label: "Along red", type: "length", value: at[0], min: -100000, max: 100000 },
      { id: "y", label: "Along green", type: "length", value: at[1], min: -100000, max: 100000 },
      { id: "z", label: "Along blue", type: "length", value: at[2], min: -100000, max: 100000 },
      { id: "yaw", section: "Facing", label: "Degrees from red toward green", type: "number", value: 0 },
    ],
  });
  if (!a) return;
  // one spawn point: the old one goes
  const info = await ctx.run({ cmd: "info" });
  const old = ((info.ok && info.groups) || []).filter((g) => /^\s*spawn\s*point\b/i.test(g.name || "")).map((g) => g.id);
  if (old.length) await ctx.run({ cmd: "delete", ids: old });
  const deg = Math.round(((((Number(a.yaw) || 0) % 360) + 540) % 360) - 180);
  const h = 0.4;
  const r = await box(ctx, `Spawn point ${deg}`, [a.x - h, a.y - h, a.z], [a.x + h, a.y + h, a.z + 0.03]);
  if (!r.ok) return ctx.toast(r.error || "Couldn't place the spawn point.");
  ctx.toast("Spawn point placed. Play starts here.");
});

sketchcraft.command("add-trigger", async (ctx) => {
  const at = (await pickedFace(ctx)) || [0, 0, 0];
  const a = await ctx.ask({
    title: "Trigger",
    text: "A box that shows a message when you walk into it in Play. It is not drawn or solid there. Pick a face first to stand it on that face.",
    ok: "Add",
    fields: [
      { id: "msg", label: "Message", type: "text", value: "Welcome" },
      { id: "w", section: "Size", label: "Width (red)", type: "length", value: 2, min: 0.1, max: 1000 },
      { id: "d", label: "Depth (green)", type: "length", value: 2, min: 0.1, max: 1000 },
      { id: "h", label: "Height (blue)", type: "length", value: 2.5, min: 0.1, max: 1000 },
      { id: "x", section: "Middle of its floor", label: "Along red", type: "length", value: at[0], min: -100000, max: 100000 },
      { id: "y", label: "Along green", type: "length", value: at[1], min: -100000, max: 100000 },
      { id: "z", label: "Along blue", type: "length", value: at[2], min: -100000, max: 100000 },
    ],
  });
  if (!a) return;
  const msg = cleanMessage(a.msg);
  if (!msg) return ctx.toast("Type the message to show.");
  const r = await box(ctx, `Trigger: ${msg}`, [a.x - a.w / 2, a.y - a.d / 2, a.z], [a.x + a.w / 2, a.y + a.d / 2, a.z + a.h]);
  if (!r.ok) return ctx.toast(r.error || "Couldn't add the trigger.");
  ctx.toast(`Trigger added: walking into it shows “${msg}”.`);
});

sketchcraft.command("make-trigger", async (ctx) => {
  const ids = (ctx.selection && ctx.selection.groups) || [];
  if (!ids.length) return ctx.toast("Pick a group first: draw a box, make it a group, then pick it.");
  const a = await ctx.ask({
    title: "Make trigger",
    text: `Turns ${ids.length === 1 ? "the picked group" : `the ${ids.length} picked groups`} into a trigger volume: walking into it in Play shows the message. It is not drawn or solid there.`,
    ok: "Make trigger",
    fields: [{ id: "msg", label: "Message", type: "text", value: "Welcome" }],
  });
  if (!a) return;
  const msg = cleanMessage(a.msg);
  if (!msg) return ctx.toast("Type the message to show.");
  for (const id of ids) await ctx.run({ cmd: "rename", id, name: `Trigger: ${msg}` });
  ctx.toast(`Made ${ids.length} ${ids.length === 1 ? "trigger" : "triggers"}.`);
});

// ---------------------------------------------------------------------------------------------------------------------
// "Play mode: sample block island": a small island made of 1 m cubes to walk and jump through (press Play afterwards).
// Everything is drawn as one closed shell of faces per group (`polygons`, exact), with the faces between two cubes
// left out, so the whole island is a few thousand faces and a handful of commands. Meters, Z up. It is all arithmetic
// (no random), so it comes out the same every time.

const ISLAND = {
  /** the tower's south-west corner cell, a 6 x 6 ring of steps round a 4 x 4 core */
  tower: [2, 1],
  /** how tall the tower is above the ground, and how tall each step is (the app's STEP is 0.45) */
  towerHeight: 8,
  stepRise: 0.4,
};

/** is the cell (i, j), 1 m wide with its corner at (i, j), land? A square with its corners cut off */
function isLand(i, j) {
  if (i < -12 || i > 11 || j < -12 || j > 11) return false;
  return Math.hypot(i + 0.5, j + 0.5) <= 15.2;
}

/** the cell is on the water's edge */
const isShore = (i, j) => isLand(i, j) && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => !isLand(i + a, j + b));

/** how many blocks the ground stands (1 to 4) at cell (i, j): two hills on a flat island, none by the tower */
function groundHeight(i, j) {
  const [tx, ty] = ISLAND.tower;
  if (i >= tx - 2 && i < tx + 8 && j >= ty - 2 && j < ty + 8) return 1;
  const x = i + 0.5, y = j + 0.5;
  const bump = (a, cx, cy, s) => a * Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (2 * s * s));
  const h = 1 + bump(3.4, -5.5, 3.5, 3.2) + bump(1.8, -3.5, -4.5, 2.8) + bump(1.2, 6, -6.5, 2.2);
  return Math.max(1, Math.min(4, Math.round(h)));
}

/** the sand: the water's edge is a low slab, the next ring in a full block */
function sandHeight(i, j) {
  if (!isLand(i, j)) return 0;
  if (isShore(i, j)) return ISLAND.stepRise;
  return [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => isShore(i + a, j + b)) ? 1 : 0;
}

/** cut the box into cubes at most 1 m a side, from its low corner */
function cubesOf([x0, y0, z0, x1, y1, z1]) {
  const cuts = (a, b) => {
    const out = [];
    for (let v = a; v < b - 1e-9; ) {
      const n = Math.min(b, v + 1);
      out.push([v, n]);
      v = n;
    }
    return out;
  };
  const out = [];
  for (const [a, b] of cuts(x0, x1)) for (const [c, d] of cuts(y0, y1)) for (const [e, f] of cuts(z0, z1)) out.push([a, c, e, b, d, f]);
  return out;
}

/**
 * The outside faces of these boxes as quads facing outward. A face two boxes share is dropped (it is inside), and the
 * faces on the floor (z = 0) are left out: nobody sees them.
 */
function shellOf(boxes) {
  const key = (axis, at, a0, a1, b0, b1) => [axis, at, a0, a1, b0, b1].map((v) => (typeof v === "number" ? Math.round(v * 1000) : v)).join(",");
  const faces = new Map();
  for (const [x0, y0, z0, x1, y1, z1] of boxes) {
    // [axis, where on it, the two ranges on the other axes, which way is out]
    const sides = [
      [0, x0, y0, y1, z0, z1, -1], [0, x1, y0, y1, z0, z1, 1],
      [1, y0, x0, x1, z0, z1, -1], [1, y1, x0, x1, z0, z1, 1],
      [2, z0, x0, x1, y0, y1, -1], [2, z1, x0, x1, y0, y1, 1],
    ];
    for (const [axis, at, a0, a1, b0, b1, out] of sides) {
      const k = key(axis, at, a0, a1, b0, b1);
      if (faces.has(k)) faces.set(k, null);
      else faces.set(k, [axis, at, a0, a1, b0, b1, out]);
    }
  }
  const quads = [];
  for (const f of faces.values()) {
    if (!f) continue;
    const [axis, at, a0, a1, b0, b1, out] = f;
    if (axis === 2 && out < 0 && Math.abs(at) < 1e-9) continue;
    const at3 = (a, b) => (axis === 0 ? [at, a, b] : axis === 1 ? [a, at, b] : [a, b, at]);
    const q = [at3(a0, b0), at3(a1, b0), at3(a1, b1), at3(a0, b1)];
    // wound counter-clockwise seen from outside: the corners as listed face +x, -y or +z for axis 0, 1 or 2
    quads.push((axis === 1 ? -1 : 1) === out ? q : q.reverse());
  }
  return quads;
}

/** every cube of a column of cells from z0 up to z1 */
const column = (i, j, z0, z1) => cubesOf([i, j, z0, i + 1, j + 1, z1]);

/** the whole island as data: nested groups with their boxes, their material, and the markers */
function buildIsland() {
  const [tx, ty] = ISLAND.tower;
  const ground = [], sand = [], trunks = [], leaves = [], core = [], steps = [], platforms = [];
  for (let i = -12; i < 12; i++) {
    for (let j = -12; j < 12; j++) {
      if (!isLand(i, j)) continue;
      const s = sandHeight(i, j);
      if (s) sand.push(...column(i, j, 0, s));
      else ground.push(...column(i, j, 0, groundHeight(i, j)));
    }
  }
  // the tower: a stone core, and a ring of steps climbing once round it, each one 0.4 m higher than the last
  const g = groundHeight(tx, ty);
  core.push(...cubesOf([tx + 1, ty + 1, g, tx + 5, ty + 5, g + ISLAND.towerHeight]));
  const ring = [];
  for (let i = 0; i < 6; i++) ring.push([tx + i, ty]);
  for (let j = 1; j < 6; j++) ring.push([tx + 5, ty + j]);
  for (let i = 4; i >= 0; i--) ring.push([tx + i, ty + 5]);
  for (let j = 4; j >= 1; j--) ring.push([tx, ty + j]);
  ring.forEach(([i, j], k) => steps.push(...column(i, j, g, g + ISLAND.stepRise * (k + 1))));
  // trees: a trunk 3 or 4 blocks high with a clump of leaves round and over its top
  for (const [i, j, t] of [[-8, -7, 3], [7, -7, 4], [-9, 7, 3], [-1, 8, 4]]) {
    const h = groundHeight(i, j);
    trunks.push(...column(i, j, h, h + t));
    const top = h + t;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      if (a || b) leaves.push([i + a, j + b, top - 1, i + a + 1, j + b + 1, top]);
      leaves.push([i + a, j + b, top, i + a + 1, j + b + 1, top + 1]);
    }
    leaves.push([i, j, top + 1, i + 1, j + 1, top + 2]);
  }
  // floating platforms from the tower's top, over the island, each a jump away and a little higher than the last
  const top = g + ISLAND.towerHeight;
  const slabs = [
    [9, 3, 11, 5, top],
    [9, 6.8, 11, 8.8, top + 0.5],
    [8, 10.6, 10, 12.6, top + 1],
    [3.2, 10.6, 6.2, 13.6, top + 1.5],
  ];
  for (const [x0, y0, x1, y1, z] of slabs) platforms.push(...cubesOf([x0, y0, z - 1, x1, y1, z]));
  const last = slabs[slabs.length - 1];
  const sandTop = 1;
  return {
    groups: [
      { name: "Ground", material: "Meadow green", color: [0.42, 0.55, 0.3], boxes: ground },
      { name: "Beach", material: "Sand", color: [0.85, 0.77, 0.55], boxes: sand },
      { name: "Water", material: "Water blue", color: [0.2, 0.45, 0.72], boxes: [[-16, -16, -0.3, 16, 16, 0]] },
      { name: "Trees", children: [
        { name: "Tree trunks", material: "Wood brown", color: [0.45, 0.3, 0.17], boxes: trunks },
        { name: "Tree leaves", material: "Leaf green", color: [0.2, 0.42, 0.2], boxes: leaves },
      ] },
      { name: "Tower", children: [
        { name: "Tower core", material: "Stone grey", color: [0.5, 0.5, 0.52], boxes: core },
        { name: "Tower steps", material: "Light stone grey", color: [0.68, 0.68, 0.7], boxes: steps },
      ] },
      { name: "Platforms", material: "Pale wood", color: [0.72, 0.58, 0.38], boxes: platforms },
    ],
    // the way a spawn point faces: from red toward green, here at the tower
    spawn: { at: [0.5, -10.5, sandTop], yaw: Math.round((Math.atan2(ty + 3 - -10.5, tx + 3 - 0.5) * 180) / Math.PI) },
    triggers: [
      { message: "Welcome to Block island. The tower is ahead.", from: [-0.5, -9, groundHeight(0, -9)], size: [2, 2, 2.5] },
      { message: "You made it to the lookout!", from: [tx + 2, ty + 2, top], size: [2, 2, 2.5] },
      { message: "You crossed the sky bridge!", from: [(last[0] + last[2]) / 2 - 1, (last[1] + last[3]) / 2 - 1, last[4]], size: [2, 2, 2.5] },
    ],
  };
}

sketchcraft.command("sample-island", async (ctx) => {
  const run = async (cmd) => {
    const r = await ctx.run(cmd);
    if (!r || r.ok === false) throw new Error((r && r.error) || cmd.cmd);
    return r;
  };
  const island = buildIsland();
  /** a group of these boxes' outside faces, painted with its material */
  const draw = async (spec) => {
    const g = await run({ cmd: "begin_group", name: spec.name });
    if (spec.children) for (const c of spec.children) await draw(c);
    if (spec.boxes) {
      const quads = shellOf(spec.boxes);
      for (let n = 0; n < quads.length; n += 1500) await run({ cmd: "polygons", items: quads.slice(n, n + 1500), exact: true });
    }
    await run({ cmd: "end_group" });
    if (spec.material) {
      await run({ cmd: "material", name: spec.material, color: spec.color, roughness: 1, metalness: 0 });
      await run({ cmd: "paint", ids: [g.group], material: spec.material });
    }
    return g.group;
  };
  /** a closed box as a group with this name (a spawn point or a trigger) */
  const marker = async (name, [x, y, z], [w, d, h]) => {
    await run({ cmd: "begin_group", name });
    await run({ cmd: "polygons", items: shellOf([[x, y, z, x + w, y + d, z + h]]), exact: true });
    await run({ cmd: "end_group" });
  };
  try {
    // an earlier spawn point goes: Play has only one
    const info = await ctx.run({ cmd: "info" });
    const old = ((info && info.ok && info.groups) || []).filter((x) => /^\s*spawn\s*point\b/i.test(x.name || "")).map((x) => x.id);
    if (old.length) await run({ cmd: "delete", ids: old });
    for (const spec of island.groups) await draw(spec);
    const s = island.spawn;
    await marker(`Spawn point ${s.yaw}`, [s.at[0] - 0.4, s.at[1] - 0.4, s.at[2]], [0.8, 0.8, 0.03]);
    for (const t of island.triggers) await marker(`Trigger: ${t.message}`, t.from, t.size);
  } catch (e) {
    return ctx.toast("Couldn't make the island: " + e.message);
  }
  ctx.toast("Block island is ready. Press Play: you start on the beach, facing the tower.");
});
