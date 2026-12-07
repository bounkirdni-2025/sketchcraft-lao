// Animation timeline (#412): keyframes on groups and components. Having this plugin installed and on is what shows the
// dope sheet inside the Previz timeline (File > Timeline…): the app draws it, the way the flipbook bar is drawn for
// Trace a GIF. These commands set and clear keys without it. Keys are changes on top of the model (a move in meters, a
// turn in degrees about the object's centre, a scale factor, shown or hidden); the model itself never moves.
//
// The playhead is the timeline's: while it shows a pose, `anim_key` keys that time (without one, the start).

const CURVES = { Smooth: "auto", Linear: "linear", Stepped: "stepped", Flat: "flat" };
const EASES = { None: "none", "Slow start": "in", "Slow end": "out", "Slow both ends": "in_out" };

function picked(ctx) {
  const s = ctx.selection || {};
  return [...(s.groups || []), ...(s.instances || [])];
}

sketchcraft.command("set-key", async (ctx) => {
  const ids = picked(ctx);
  if (!ids.length) return ctx.toast("Pick a group or a component first.");
  // what the first one has at the playhead, to start the form from
  const e = await ctx.run({ cmd: "anim_eval", ids: [ids[0]] });
  const now = e.ok ? e.poses[0] : null;
  const at = e.ok ? e.time : 0;
  const pos = now ? now.position : [0, 0, 0];
  const rot = now ? now.rotation : [0, 0, 0];
  const scl = now ? now.scale : [1, 1, 1];
  const a = await ctx.ask({
    title: "Set key",
    text: `Keys ${ids.length} ${ids.length === 1 ? "object" : "objects"} at ${at.toFixed(2)} s (the timeline's playhead). The values are changes on top of the model.`,
    ok: "Set key",
    fields: [
      { id: "px", section: "Move", label: "Along red", type: "length", value: pos[0], min: -1000, max: 1000 },
      { id: "py", label: "Along green", type: "length", value: pos[1], min: -1000, max: 1000 },
      { id: "pz", label: "Along blue", type: "length", value: pos[2], min: -1000, max: 1000 },
      { id: "rx", section: "Turn (degrees)", label: "About red", type: "number", value: rot[0] },
      { id: "ry", label: "About green", type: "number", value: rot[1] },
      { id: "rz", label: "About blue", type: "number", value: rot[2] },
      { id: "s", section: "Size", label: "Scale", type: "number", value: scl[0], hint: "1 is the size it is drawn at" },
      { id: "vis", label: "Shown", type: "check", value: now ? now.visible : true },
      { id: "curve", section: "Curve to the next key", label: "Shape", type: "choice", options: Object.keys(CURVES) },
      { id: "ease", label: "Easing", type: "choice", options: Object.keys(EASES) },
    ],
  });
  if (!a) return;
  const r = await ctx.run({
    cmd: "anim_key",
    ids,
    position: [a.px, a.py, a.pz],
    rotation: [a.rx, a.ry, a.rz],
    scale: a.s,
    visible: !!a.vis,
    interp: CURVES[a.curve] || "auto",
    ease: EASES[a.ease] || "none",
  });
  if (!r.ok) return ctx.toast(r.error || "Couldn't set the key.");
  ctx.toast(`Keyed ${ids.length} ${ids.length === 1 ? "object" : "objects"} at ${r.time.toFixed(2)} s.`);
});

sketchcraft.command("clear-keys", async (ctx) => {
  const ids = picked(ctx);
  if (!ids.length) return ctx.toast("Pick a group or a component first.");
  const r = await ctx.run({ cmd: "anim_clear", ids });
  if (!r.ok) return ctx.toast(r.error || "Couldn't clear the keys.");
  ctx.toast(r.removed ? `Removed ${r.removed} ${r.removed === 1 ? "key" : "keys"}.` : "Nothing to clear: those have no keys.");
});

// "Animation timeline: sample desk lamp": a desk and a lamp that slides along it, nods its head and flickers its
// bulb, keyed over 4 seconds at 24 fps, to open in the Animate tab and press play.
sketchcraft.command("sample-lamp", async (ctx) => {
  const run = async (cmd) => {
    const r = await ctx.run(cmd);
    if (!r || r.ok === false) throw new Error((r && r.error) || cmd.cmd);
    return r;
  };
  const cyl = async (r, z0, h) => {
    const c = await run({ cmd: "circle", center: [0, 0, z0], radius: r, segments: 32 });
    await run({ cmd: "pushpull", face: c.face ?? (c.faces || [])[0], distance: h });
  };
  const box = async (a, b) => {
    const f = await run({ cmd: "rect", from: [a[0], a[1], a[2]], to: [b[0], b[1], a[2]] });
    await run({ cmd: "pushpull", face: f.face, distance: b[2] - a[2] });
  };
  const group = async (name, build, color) => {
    const g = await run({ cmd: "begin_group", name });
    await build();
    await run({ cmd: "end_group" });
    if (color) await run({ cmd: "paint", ids: [g.group], color });
    return g.group;
  };
  try {
    await group("Desk", async () => {
      await box([-0.6, -0.35, 0.72], [0.6, 0.35, 0.76]);
      for (const [x, y] of [[-0.55, -0.3], [0.52, -0.3], [-0.55, 0.27], [0.52, 0.27]]) await box([x, y, 0], [x + 0.03, y + 0.03, 0.72]);
    }, [0.55, 0.38, 0.24]);
    let head, bulb;
    const lamp = await group("Desk lamp", async () => {
      await group("Base", () => cyl(0.09, 0.76, 0.025), [0.12, 0.12, 0.14]);
      await group("Pole", () => cyl(0.012, 0.785, 0.435), [0.75, 0.75, 0.78]);
      head = await group("Lamp head", async () => {
        // the shade: an open cone, r 0.11 at the bottom to r 0.04 at the top, and its top
        const n = 32;
        const ring = (r, z) => Array.from({ length: n }, (_, i) => [r * Math.cos((2 * Math.PI * i) / n), r * Math.sin((2 * Math.PI * i) / n), z]);
        const lo = ring(0.11, 1.1);
        const hi = ring(0.04, 1.22);
        const items = [];
        for (let i = 0; i < n; i++) items.push([lo[i], lo[(i + 1) % n], hi[(i + 1) % n], hi[i]]);
        items.push(hi);
        await run({ cmd: "polygons", items, exact: true });
        bulb = await group("Bulb", () => cyl(0.028, 1.12, 0.05), [1, 0.85, 0.35]);
      }, [0.8, 0.12, 0.1]);
    });
    await run({ cmd: "anim_range", fps: 24, start: 0, end: 4 });
    // the lamp slides along the desk and back
    for (const [frame, x, more] of [[0, 0, { ease: "in_out" }], [48, 0.3, { ease: "in_out" }], [96, 0, {}]]) {
      await run({ cmd: "anim_key", ids: [lamp], frame, position: [x, 0, 0], interp: "auto", ...more });
    }
    // the head nods forward, back, then looks to the side
    for (const [frame, rotation] of [[0, [0, 0, 0]], [24, [25, 0, 0]], [48, [-20, 0, 0]], [72, [0, 30, 0]], [96, [0, 0, 0]]]) {
      await run({ cmd: "anim_key", ids: [head], frame, rotation, interp: "auto" });
    }
    // the bulb flickers
    for (const [frame, visible] of [[0, true], [30, false], [34, true], [38, false], [44, true]]) {
      await run({ cmd: "anim_key", ids: [bulb], frame, visible, interp: "stepped" });
    }
  } catch (e) {
    return ctx.toast("Couldn't make the sample: " + e.message);
  }
  ctx.toast("A desk lamp with 4 seconds of keys: open the Animate tab and press play.");
});
