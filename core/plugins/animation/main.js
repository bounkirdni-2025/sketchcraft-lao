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
