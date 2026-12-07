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
