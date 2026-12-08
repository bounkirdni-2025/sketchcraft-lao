// Cabinets (#543): kitchen and casework cabinets from a few numbers.
//
// "Cabinet builder: new run…" splits a run (a length, or a picked edge along a wall) into boxes: base, wall or tall,
// each with doors, a drawer stack, open shelves, a sink front or a filler. Every board is its own named group inside a
// component per cabinet, so Cut list and Board feet read it straight away. The component keeps its numbers as
// attributes (cab_*), and "Cabinet builder: edit cabinet…" reads them back, asks for new ones and rebuilds that
// cabinet where it stood. "Cabinet builder: sample kitchen" builds a 3 m run to try it on.
//
// A cabinet is made in its own frame: x along the run, y from its front (0) to the wall (depth), z up. Doors and
// drawer fronts stand in front of y = 0; the carcass is behind it. The component is then turned and moved onto the run.

const MAX_BOXES = 24;
const FRONT_T = 0.019; // doors and drawer fronts
const FRAME_T = 0.019; // face frame thickness
const FRAME_W = 0.038; // face frame stile and rail width
const COUNTER_T = 0.038;
const FALSE_FRONT = 0.14;
const KICK_SETBACK = 0.07;

const COLORS = {
  "Warm white": [0.9, 0.89, 0.85],
  "Sage green": [0.56, 0.65, 0.57],
  "Navy": [0.2, 0.26, 0.38],
  "Natural oak": [0.74, 0.58, 0.38],
  "Charcoal": [0.27, 0.28, 0.3],
};
const MATERIALS = {
  carcass: ["Cabinet birch ply", [0.85, 0.72, 0.52]],
  back: ["Cabinet hardboard", [0.82, 0.78, 0.68]],
  kick: ["Cabinet toe kick", [0.22, 0.2, 0.19]],
  counter: ["Cabinet countertop", [0.3, 0.31, 0.33]],
};
const FRONTS = ["Doors", "Drawers", "Open shelves", "Sink base", "Filler"];
const FRONT_CODE = { Doors: "door", Drawers: "drawers", "Open shelves": "open", "Sink base": "sink", Filler: "filler" };
const KINDS = { Base: "base", Wall: "wall", Tall: "tall" };
const KIND_NAME = { base: "Base cabinet", wall: "Wall cabinet", tall: "Tall cabinet" };
const DEFAULTS = {
  base: { height: 0.87, depth: 0.58, toe: 0.1, mount: 0, shelves: 1 },
  wall: { height: 0.72, depth: 0.32, toe: 0, mount: 1.45, shelves: 1 },
  tall: { height: 2.1, depth: 0.6, toe: 0.1, mount: 0, shelves: 4 },
};

// ---- numbers -----------------------------------------------------------------------------------------------------

const mm = (m) => `${Math.round(m * 1000)} mm`;
const lengthFormatter = (units) => (m) => {
  if (units === "ft" || units === "in") {
    const i = Math.round((m / 0.0254) * 8) / 8;
    return `${Math.floor(i / 12)}' ${+(i % 12).toFixed(3)}"`;
  }
  return units === "m" ? `${+m.toFixed(3)} m` : mm(m);
};

/** "600", "60cm", "2'", "24in" → meters; a bare number is in the model's units. NaN when it isn't a length. */
function parseLength(text, units) {
  const m = /^\s*(-?\d*\.?\d+)\s*(mm|cm|m|in|"|ft|')?\s*$/i.exec(String(text));
  if (!m) return NaN;
  const per = { mm: 0.001, cm: 0.01, m: 1, in: 0.0254, '"': 0.0254, ft: 0.3048, "'": 0.3048 };
  const v = parseFloat(m[1]);
  if (!m[2] && (!units || units === "m") && v >= 10) return v * 0.001; // 600 in a model counted in meters is surely millimeters
  const u = (m[2] || units || "m").toLowerCase();
  return v * (per[u] ?? 1);
}

/** a comma-separated list of lengths, or null if one of them isn't one */
function parseLengths(text, units) {
  const parts = String(text || "").split(/[,;]/).map((s) => s.trim()).filter(Boolean);
  const out = parts.map((p) => parseLength(p, units));
  return out.some((x) => !(x > 0)) ? null : out;
}

// ---- what a cabinet is made of: a plan of boards, as boxes in the cabinet's own frame ----------------------------

/**
 * The boards of one cabinet. `s` is its settings (all meters): kind, width, height, depth, toe, t (carcass), back,
 * frame (bool), reveal, front ("door", "door1", "door2", "drawers", "open", "sink", "filler"), shelves, drawers,
 * drawerHeights (the first few, top to bottom). Each board is { name, mat, a, b }: opposite corners of a box.
 */
function planBoards(s) {
  const { width: w, height: H, depth: D, t: T, back: bt, reveal: r } = s;
  const kind = s.kind;
  const tk = kind === "wall" ? 0 : s.toe;
  const ffd = s.frame ? FRAME_T : 0; // the carcass starts behind the face frame
  const boards = [];
  const box = (name, mat, a, b) => boards.push({ name, mat, a, b });
  const front = s.front;

  if (front === "filler") {
    box("Filler", "front", [0, -FRONT_T, tk], [w, T - FRONT_T, H]);
    return boards;
  }

  // the carcass
  const zBottom = tk; // underside of the bottom board
  const yBack = D - bt;
  box("Side", "carcass", [0, ffd, 0], [T, yBack, H]);
  box("Side", "carcass", [w - T, ffd, 0], [w, yBack, H]);
  box("Bottom", "carcass", [T, ffd, zBottom], [w - T, yBack, zBottom + T]);
  if (kind === "base") {
    // a base cabinet's top is two stretchers, so the drawers and the sink can reach in
    const sw = Math.min(0.08, (yBack - ffd) / 3);
    box("Top stretcher", "carcass", [T, ffd, H - T], [w - T, ffd + sw, H]);
    box("Top stretcher", "carcass", [T, yBack - sw, H - T], [w - T, yBack, H]);
  } else {
    box("Top", "carcass", [T, ffd, H - T], [w - T, yBack, H]);
  }
  box("Back", "back", [0, yBack, 0], [w, D, H]);
  if (tk > 0) box("Toe kick", "kick", [T, ffd > KICK_SETBACK ? ffd : KICK_SETBACK, 0], [w - T, (ffd > KICK_SETBACK ? ffd : KICK_SETBACK) + T, tk]);

  // shelves: the open ones, and the adjustable one or two behind doors
  const nShelves = front === "drawers" || front === "sink" ? 0 : front === "open" ? Math.max(3, Math.round(s.shelves)) : Math.max(0, Math.round(s.shelves));
  if (nShelves) {
    const lo = zBottom + T;
    const hi = H - T;
    const gap = (hi - lo - nShelves * T) / (nShelves + 1);
    for (let i = 1; i <= nShelves; i++) {
      const z = lo + i * gap + (i - 1) * T;
      box("Shelf", "carcass", [T, ffd + 0.005, z], [w - T, yBack - 0.005, z + T]);
    }
  }

  // the fronts stand in front of y = 0, with half a reveal round each edge
  const zLo = (kind === "wall" ? 0 : tk) + r / 2;
  const zHi = H - r / 2;
  const doors = (zA, zB) => {
    const two = front === "door2" || (front !== "door1" && w > 0.601);
    if (two) {
      box("Door", "front", [r / 2, -FRONT_T, zA], [w / 2 - r / 4, 0, zB]);
      box("Door", "front", [w / 2 + r / 4, -FRONT_T, zA], [w - r / 2, 0, zB]);
    } else {
      box("Door", "front", [r / 2, -FRONT_T, zA], [w - r / 2, 0, zB]);
    }
    return two;
  };
  let two = false;
  const mids = []; // where a face frame has a rail (z) between fronts
  if (front === "door" || front === "door1" || front === "door2") {
    two = doors(zLo, zHi);
  } else if (front === "sink") {
    box("False front", "front", [r / 2, -FRONT_T, zHi - FALSE_FRONT], [w - r / 2, 0, zHi]);
    two = doors(zLo, zHi - FALSE_FRONT - r);
    mids.push(zHi - FALSE_FRONT - r / 2);
  } else if (front === "drawers") {
    const n = Math.max(1, Math.round(s.drawers));
    const avail = zHi - zLo;
    const given = (s.drawerHeights || []).slice(0, n - 1);
    const used = given.reduce((a, b) => a + b, 0) + given.length * r;
    const rest = n - given.length;
    const each = (avail - used - (rest - 1) * r) / rest;
    const heights = [...given, ...Array(rest).fill(each)];
    let top = zHi;
    for (let i = 0; i < n; i++) {
      const h = heights[i];
      const z0 = top - h;
      box("Drawer front", "front", [r / 2, -FRONT_T, z0], [w - r / 2, 0, top]);
      // the drawer box behind it: two sides, a back and a bottom, 12 mm slides each side
      const dt = 0.012;
      const x0 = T + 0.0125;
      const x1 = w - T - 0.0125;
      const y1 = yBack - 0.02;
      const zb = z0 + 0.02;
      const zt = Math.max(zb + 0.05, top - 0.04);
      box("Drawer side", "carcass", [x0, ffd, zb], [x0 + dt, y1, zt]);
      box("Drawer side", "carcass", [x1 - dt, ffd, zb], [x1, y1, zt]);
      box("Drawer back", "carcass", [x0 + dt, y1 - dt, zb], [x1 - dt, y1, zt]);
      box("Drawer bottom", "back", [x0 + dt, ffd, zb], [x1 - dt, y1 - dt, zb + 0.006]);
      if (i < n - 1) mids.push(z0 - r / 2);
      top = z0 - r;
    }
  }

  // a face frame: two stiles and a rail top and bottom (and between fronts), standing behind the fronts
  if (s.frame) {
    const zA = kind === "wall" ? 0 : tk;
    box("Face frame stile", "front", [0, 0, zA], [FRAME_W, ffd, H]);
    box("Face frame stile", "front", [w - FRAME_W, 0, zA], [w, ffd, H]);
    box("Face frame rail", "front", [FRAME_W, 0, zA], [w - FRAME_W, ffd, zA + FRAME_W]);
    box("Face frame rail", "front", [FRAME_W, 0, H - FRAME_W], [w - FRAME_W, ffd, H]);
    for (const z of mids) box("Face frame rail", "front", [FRAME_W, 0, z - FRAME_W / 2], [w - FRAME_W, ffd, z + FRAME_W / 2]);
    if (two) box("Face frame stile", "front", [w / 2 - FRAME_W / 2, 0, zA + FRAME_W], [w / 2 + FRAME_W / 2, ffd, front === "sink" ? mids[0] - FRAME_W / 2 : H - FRAME_W]);
  }
  return boards;
}

// ---- building ----------------------------------------------------------------------------------------------------

function toolkit(ctx) {
  const run = async (cmd) => {
    const r = await ctx.run(cmd);
    if (!r || r.ok === false) throw new Error((r && r.error) || `${cmd.cmd} failed`);
    return r;
  };
  // a command whose answer isn't needed is fired without waiting (the app answers them in order), so the build isn't
  // one round trip per board; flush() waits for them all and throws the first failure
  const pending = [];
  const fire = (cmd) => {
    const p = run(cmd);
    p.catch(() => {});
    pending.push(p);
  };
  const flush = async () => {
    await Promise.all(pending.splice(0));
  };
  const made = new Set();
  const material = async (key, front) => {
    const [name, color] = key === "front" ? [`Cabinet fronts: ${front.name}`, front.color] : MATERIALS[key];
    if (!made.has(name)) {
      fire({ cmd: "material", name, color, roughness: 0.6 });
      made.add(name);
    }
    return name;
  };
  /** one board: a closed box (six outward-facing faces in one command) as its own named group. Not painted yet. */
  const board = async (b) => {
    const [x0, y0, z0] = b.a;
    const [x1, y1, z1] = b.b;
    const g = await run({ cmd: "begin_group", name: b.name });
    fire({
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
    fire({ cmd: "end_group" });
    return g.group;
  };
  /** paint boards in as few commands as there are materials: `built` is [{ b, id }] */
  const paintAll = async (built, front) => {
    const by = new Map();
    for (const { b, id } of built) by.set(b.mat, [...(by.get(b.mat) ?? []), id]);
    for (const [mat, ids] of by) fire({ cmd: "paint", ids, material: await material(mat, front) });
  };
  return { run, fire, flush, board, paintAll };
}

/** the settings a cabinet keeps, as the strings the engine stores */
function toAttrs(s, frame) {
  const a = {
    cab_kind: s.kind,
    cab_front: s.front,
    cab_w: String(s.width),
    cab_h: String(s.height),
    cab_d: String(s.depth),
    cab_toe: String(s.toe),
    cab_t: String(s.t),
    cab_back: String(s.back),
    cab_frame: s.frame ? "1" : "0",
    cab_reveal: String(s.reveal),
    cab_shelves: String(s.shelves),
    cab_drawers: String(s.drawers),
    cab_color: s.color,
    cab_x: String(frame.at[0]),
    cab_y: String(frame.at[1]),
    cab_z: String(frame.at[2]),
    cab_angle: String(frame.angle),
  };
  if (s.drawerHeights && s.drawerHeights.length) a.cab_dh = s.drawerHeights.join(",");
  return a;
}

function fromAttrs(a) {
  const n = (k, d) => (a[k] !== undefined && a[k] !== "" && isFinite(+a[k]) ? +a[k] : d);
  const kind = a.cab_kind;
  return {
    kind,
    front: a.cab_front || "door",
    width: n("cab_w", 0.6),
    height: n("cab_h", DEFAULTS[kind].height),
    depth: n("cab_d", DEFAULTS[kind].depth),
    toe: n("cab_toe", DEFAULTS[kind].toe),
    t: n("cab_t", 0.018),
    back: n("cab_back", 0.006),
    frame: a.cab_frame === "1",
    reveal: n("cab_reveal", 0.003),
    shelves: n("cab_shelves", 1),
    drawers: n("cab_drawers", 3),
    drawerHeights: a.cab_dh ? a.cab_dh.split(",").map(Number).filter((x) => x > 0) : [],
    color: a.cab_color || "Warm white",
    frame3: { at: [n("cab_x", 0), n("cab_y", 0), n("cab_z", 0)], angle: n("cab_angle", 0) },
  };
}

/**
 * Build one cabinet: a group with a group per board inside it (so Cut list sees each board), turned and moved onto its
 * place on the run. `frame` is { at: [x, y, z], angle } (degrees about blue). The cabinet's settings live on a flat,
 * paper-thin component inside it, "Cabinet settings <group id>", on the back of the back panel: a flat thing is never a
 * part, so it doesn't show in the cut list. Returns the cabinet group's id.
 */
async function buildCabinet(kit, s, frame) {
  const front = { name: s.color, color: COLORS[s.color] || COLORS["Warm white"] };
  const label = s.front === "filler" ? "Filler" : KIND_NAME[s.kind];
  const g = await kit.run({ cmd: "begin_group", name: `${label} ${Math.round(s.width * 1000)}` });
  const built = [];
  for (const b of planBoards(s)) built.push({ b, id: await kit.board(b) });
  await kit.paintAll(built, front);
  const y = s.depth + 0.0005;
  const q = await kit.run({ cmd: "rect", from: [0, y, 0], to: [0.01, y, 0.01] });
  const c = await kit.run({ cmd: "make_component", ids: [q.face], name: `${SETTINGS} ${g.group}` });
  kit.fire({ cmd: "set_attrs", id: c.instance, attrs: toAttrs(s, frame) });
  kit.fire({ cmd: "end_group" });
  placeAt(kit, g.group, frame);
  await kit.flush();
  return g.group;
}

const SETTINGS = "Cabinet settings";

function placeAt(kit, id, frame) {
  if (frame.angle) kit.fire({ cmd: "rotate", ids: [id], center: [0, 0, 0], angle: frame.angle });
  if (frame.at.some((v) => v)) kit.fire({ cmd: "move", ids: [id], by: frame.at });
}

/** a lone board (countertop, end panel), placed on the run */
async function buildSlab(kit, name, mat, a, b, frame, color) {
  const front = { name: color, color: COLORS[color] || COLORS["Warm white"] };
  const board = { name, mat, a, b };
  const id = await kit.board(board);
  await kit.paintAll([{ b: board, id }], front);
  placeAt(kit, id, frame);
  await kit.flush();
  return id;
}

// ---- a run ---------------------------------------------------------------------------------------------------------

/** the fronts for a list of boxes: a per-box list wins, then the one choice for them all */
function resolveFronts(text, fallback, n) {
  const words = String(text || "").split(/[,;]/).map((x) => x.trim().toLowerCase()).filter(Boolean);
  if (!words.length) return { fronts: Array(n).fill(fallback) };
  const known = { door: "door", doors: "door", door1: "door1", door2: "door2", drawer: "drawers", drawers: "drawers", open: "open", shelves: "open", sink: "sink", filler: "filler" };
  const bad = words.find((x) => !known[x]);
  if (bad) return { error: `"${bad}" isn't a front I know. Use door, door2, drawers, open, sink or filler.` };
  if (words.length !== n) return { error: `You listed ${words.length} fronts but the run has ${n} boxes. List one for each box, or leave it empty.` };
  return { fronts: words.map((x) => known[x]) };
}

/**
 * Build a run: `box` lists { width, front } per box, `spec` is what they share, `line` is where it stands:
 * { at, dir } (the start and the unit direction along the wall; the wall is on the left of it).
 */
async function buildRun(kit, spec, boxes, line, extras) {
  const angle = (Math.atan2(line.dir[1], line.dir[0]) * 180) / Math.PI;
  const at = (x) => [line.at[0] + line.dir[0] * x, line.at[1] + line.dir[1] * x, spec.mount];
  const ids = [];
  let x = 0;
  for (const b of boxes) {
    ids.push(await buildCabinet(kit, { ...spec, width: b.width, front: b.front }, { at: at(x), angle }));
    x += b.width;
  }
  const total = x;
  // end panels: a board the depth of the cabinet, standing where the run stops
  for (const side of ["left", "right"]) {
    if (!(extras.ends === "Both" || extras.ends === (side === "left" ? "Left end" : "Right end"))) continue;
    const x0 = side === "left" ? -spec.t : total;
    ids.push(await buildSlab(kit, "End panel", "front", [0, -FRONT_T, 0], [spec.t, spec.depth, spec.height], { at: at(x0), angle }, spec.color));
  }
  if (extras.counter && spec.kind === "base") {
    const left = extras.ends === "Both" || extras.ends === "Left end";
    const right = extras.ends === "Both" || extras.ends === "Right end";
    const over = extras.overhang;
    const x0 = left ? -spec.t : -over;
    const x1 = total + (right ? spec.t : over);
    ids.push(await buildSlab(kit, "Countertop", "counter", [0, -FRONT_T - over, spec.height], [x1 - x0, spec.depth, spec.height + COUNTER_T], { at: at(x0), angle }, spec.color));
  }
  return ids;
}

/** widths for a run: those listed, or the length cut evenly into boxes no wider than `max` */
function splitRun(length, listed, max) {
  if (listed && listed.length) return listed;
  const n = Math.max(1, Math.ceil(length / max - 1e-9));
  return Array(n).fill(length / n);
}

// ---- forms ---------------------------------------------------------------------------------------------------------

async function runForms(ctx, fmt, edge) {
  const k = await ctx.ask({
    title: "Cabinet builder: new run",
    text: edge
      ? `The run follows the picked edge, ${fmt(edge.length)} long: the backs of the cabinets sit against it.`
      : "A run starts at the origin and goes along red, with the wall behind it (the green side). Pick an edge along a wall first to run along that instead.",
    ok: "Next",
    fields: [
      { id: "kind", label: "Kind", type: "choice", options: Object.keys(KINDS), value: "Base", section: "The run" },
      { id: "length", label: "Run length", type: "length", value: edge ? edge.length : 3, min: 0.1, max: 30, hint: "Ignored when you list box widths below" },
      { id: "max", label: "Widest box", type: "length", value: 0.9, min: 0.15, max: 1.2, hint: "The run is cut evenly into boxes no wider than this" },
      { id: "widths", label: "Box widths (optional)", type: "text", value: "", hint: "Say each one instead, such as 600, 900, 450 (a number alone is in the model's units, or add mm, cm, m, in)" },
      { id: "fronts", label: "Fronts", type: "choice", options: FRONTS, value: "Doors", section: "What is on the front" },
      { id: "list", label: "Fronts, box by box (optional)", type: "text", value: "", hint: "Such as door, sink, drawers, door2, open, filler, one per box" },
      { id: "side", label: "Cabinets stand on the", type: "choice", options: ["Right of the line", "Left of the line"], value: "Right of the line", hint: "Only for a picked edge: which side of it the cabinets stand on, looking along it from its first point" },
    ],
  });
  if (!k) return null;
  const kind = KINDS[k.kind];
  const d = DEFAULTS[kind];
  const units = ctx.units;
  const widths = String(k.widths || "").trim() ? parseLengths(k.widths, units) : [];
  if (!widths) {
    ctx.toast(`I couldn't read the box widths "${k.widths}". Write them like 600, 900, 450.`);
    return null;
  }
  const boxes = splitRun(k.length, widths, k.max);
  if (boxes.length > MAX_BOXES) {
    ctx.toast(`That makes ${boxes.length} boxes; the most in one run is ${MAX_BOXES}. Make the run shorter or the boxes wider.`);
    return null;
  }
  const picked = resolveFronts(k.list, FRONT_CODE[k.fronts], boxes.length);
  if (picked.error) {
    ctx.toast(picked.error);
    return null;
  }
  const a = await ctx.ask({
    title: `${KIND_NAME[kind]}s: ${boxes.length} ${boxes.length === 1 ? "box" : "boxes"}`,
    text: `The run is ${fmt(boxes.reduce((x, y) => x + y, 0))} long in ${boxes.length} ${boxes.length === 1 ? "box" : "boxes"}: ${boxes.map(fmt).join(", ")}. Check the numbers, then build.`,
    ok: "Build",
    fields: settingsFields(kind, d, { height: d.height, depth: d.depth, toe: d.toe, t: 0.018, back: 0.006, frame: false, reveal: 0.003, shelves: d.shelves, drawers: 3, color: "Warm white", mount: d.mount }, true),
  });
  if (!a) return null;
  const spec = readSettings(a, kind, d);
  const err = checkSpec(spec, boxes, picked.fronts, fmt);
  if (err) {
    ctx.toast(err);
    return null;
  }
  return { kind, spec, boxes: boxes.map((width, i) => ({ width, front: picked.fronts[i] })), extras: { counter: !!a.counter, overhang: a.overhang, ends: a.ends }, side: k.side };
}

function settingsFields(kind, d, v, withRunExtras) {
  const f = [
    { id: "height", label: "Height", type: "length", value: v.height, min: 0.2, max: 3, section: "Size" },
    { id: "depth", label: "Depth", type: "length", value: v.depth, min: 0.1, max: 1.2 },
  ];
  if (kind !== "wall") f.push({ id: "toe", label: "Toe kick height", type: "length", value: v.toe, min: 0, max: 0.3 });
  if (kind === "wall" && withRunExtras) f.push({ id: "mount", label: "Bottom of the cabinets", type: "length", value: v.mount, min: 0, max: 2.5, hint: "How high off the floor they hang" });
  f.push(
    { id: "t", label: "Carcass thickness", type: "length", value: v.t, min: 0.009, max: 0.04, section: "Boards" },
    { id: "back", label: "Back thickness", type: "length", value: v.back, min: 0.003, max: 0.025 },
    { id: "frame", label: "Face frame (leave off for frameless)", type: "check", value: v.frame },
    { id: "reveal", label: "Reveal between fronts", type: "length", value: v.reveal, min: 0.001, max: 0.02 },
    { id: "color", label: "Front colour", type: "choice", options: Object.keys(COLORS), value: v.color },
    { id: "shelves", label: "Shelves (open fronts have at least 3)", type: "number", value: v.shelves, min: 0, max: 8, section: "Inside" },
    { id: "drawers", label: "Drawers in a stack", type: "number", value: v.drawers, min: 1, max: 6 },
  );
  if (withRunExtras) {
    f.push({ id: "dh", label: "Drawer front heights (optional)", type: "text", value: "", hint: "The first few from the top, such as 150, 200; the rest share what is left" });
    if (kind === "base") f.push({ id: "counter", label: "Add a countertop", type: "check", value: true, section: "Extras" }, { id: "overhang", label: "Countertop overhang", type: "length", value: 0.025, min: 0, max: 0.1 });
    f.push({ id: "ends", label: "End panels", type: "choice", options: ["None", "Left end", "Right end", "Both"], value: "None" });
  } else {
    f.push({ id: "dh", label: "Drawer front heights (optional)", type: "text", value: v.dh || "", hint: "The first few from the top; the rest share what is left" });
  }
  return f;
}

function readSettings(a, kind, d) {
  return {
    kind,
    height: a.height,
    depth: a.depth,
    toe: kind === "wall" ? 0 : a.toe,
    mount: kind === "wall" ? (a.mount ?? d.mount) : 0,
    t: a.t,
    back: a.back,
    frame: !!a.frame,
    reveal: a.reveal,
    color: a.color,
    shelves: Math.round(a.shelves),
    drawers: Math.round(a.drawers),
    drawerHeights: [],
    dhText: a.dh || "",
  };
}

/** a plain-English complaint about numbers that wouldn't make a cabinet, or null */
function checkSpec(spec, boxes, fronts, fmt) {
  const w = Math.min(...boxes);
  if (spec.height <= spec.toe + 0.2) return "The cabinet isn't tall enough for its toe kick.";
  if (spec.depth <= spec.back + 0.08) return "The cabinet is too shallow for its back.";
  if (w <= 2 * spec.t + 0.04 && fronts.some((f) => f !== "filler")) return `A box ${fmt(w)} wide is too narrow for its sides. Make it wider, or make it a filler.`;
  if (spec.frame && w <= 2 * FRAME_W + 0.04 && fronts.some((f) => f !== "filler")) return "A box that narrow can't have a face frame.";
  if (spec.t * 2 + 0.02 >= spec.height) return "The boards are too thick for that height.";
  return null;
}

// ---- commands ------------------------------------------------------------------------------------------------------

sketchcraft.command("cabinet-run", async (ctx) => {
  const fmt = lengthFormatter(ctx.units);
  const edges = (ctx.selection && ctx.selection.edges) || [];
  let edge = null;
  if (edges.length) {
    const p = await ctx.run({ cmd: "path_points", path: edges });
    if (!p.ok || p.points.length < 2) return ctx.toast("The picked edges aren't one straight line along a wall. Pick just one edge, or none.");
    const first = p.points[0];
    const last = p.points[p.points.length - 1];
    const dx = last[0] - first[0];
    const dy = last[1] - first[1];
    const len = Math.hypot(dx, dy);
    if (len < 0.1) return ctx.toast("That edge is too short, or it runs straight up. Pick an edge along the floor.");
    edge = { first, last, length: len, dir: [dx / len, dy / len], z: first[2] };
  }
  const plan = await runForms(ctx, fmt, edge);
  if (!plan) return;
  try {
    await buildFromPlan(ctx, plan, edge, fmt);
  } catch (e) {
    ctx.toast("Couldn't finish the cabinets: " + e.message);
  }
});

async function buildFromPlan(ctx, plan, edge, fmt) {
  const units = ctx.units;
  const spec = { ...plan.spec };
  const dh = parseLengths(spec.dhText, units);
  if (spec.dhText.trim() && !dh) return ctx.toast(`I couldn't read the drawer heights "${spec.dhText}". Write them like 150, 200.`);
  spec.drawerHeights = dh || [];
  delete spec.dhText;
  const total = plan.boxes.reduce((x, b) => x + b.width, 0);
  // the run's frame: where its start is and which way it goes, with the wall on the left of that way
  let line;
  if (!edge) line = { at: [0, 0], dir: [1, 0] };
  else {
    const flip = plan.side === "Left of the line";
    const dir = flip ? [-edge.dir[0], -edge.dir[1]] : edge.dir;
    const from = flip ? edge.last : edge.first;
    // the edge is the wall: the backs of the cabinets (depth along the wall's left normal) sit on it
    line = { at: [from[0] + dir[1] * plan.spec.depth, from[1] - dir[0] * plan.spec.depth], dir };
  }
  if (edge) spec.mount = spec.mount + (edge.z || 0);
  const kit = toolkit(ctx);
  const t0 = Date.now();
  ctx.progress("Building the cabinets…");
  const ids = await buildRun(kit, spec, plan.boxes, line, plan.extras);
  ctx.select({ groups: ids });
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  ctx.toast(`Built ${plan.boxes.length} ${plan.boxes.length === 1 ? "box" : "boxes"}, ${fmt(total)} of ${KIND_NAME[plan.spec.kind].toLowerCase()}s, in ${secs} s. File › Plugins › Cut list… lists the boards.`);
}

sketchcraft.command("cabinet-edit", async (ctx) => {
  const fmt = lengthFormatter(ctx.units);
  const picked = (ctx.selection && ctx.selection.groups) || [];
  if (picked.length !== 1) return ctx.toast("Pick one cabinet to edit: click it so the whole cabinet is selected.");
  const id = picked[0];
  const info = await ctx.run({ cmd: "info" });
  const carrier = ((info && info.instances) || []).find((i) => i.name === `${SETTINGS} ${id}`);
  const got = carrier ? await ctx.run({ cmd: "set_attrs", id: carrier.id, attrs: {} }) : null;
  const at = (got && got.attrs) || {};
  if (!got || !got.ok || !Object.prototype.hasOwnProperty.call(DEFAULTS, at.cab_kind) || !at.cab_front) return ctx.toast("That isn't a cabinet this plugin built. Pick the whole cabinet (the countertop and end panels are built again by a new run).");
  const s = fromAttrs(at);
  const kind = s.kind;
  const d = DEFAULTS[kind];
  const a = await ctx.ask({
    title: `Edit ${KIND_NAME[kind].toLowerCase()}, ${fmt(s.width)} wide`,
    text: "Change what you like; the cabinet is rebuilt where it stands. Its neighbours and the countertop stay as they are, so a new width may leave a gap or an overlap.",
    ok: "Rebuild",
    fields: [
      { id: "width", label: "Width", type: "length", value: s.width, min: 0.1, max: 1.5, section: "Size" },
      ...settingsFields(kind, d, { ...s, dh: s.drawerHeights.join(", ") }, false),
      { id: "front", label: "Front", type: "choice", options: FRONTS, value: Object.keys(FRONT_CODE).find((k) => FRONT_CODE[k] === (s.front === "door1" || s.front === "door2" ? "door" : s.front)) || "Doors", section: "What is on the front" },
      { id: "doors", label: "Doors", type: "choice", options: ["By width", "One", "Two"], value: s.front === "door1" ? "One" : s.front === "door2" ? "Two" : "By width" },
    ],
  });
  if (!a) return;
  let front = FRONT_CODE[a.front];
  if (front === "door") front = a.doors === "One" ? "door1" : a.doors === "Two" ? "door2" : "door";
  const spec = { ...readSettings(a, kind, d), mount: s.frame3.at[2], width: a.width, front };
  const dh = parseLengths(a.dh, ctx.units);
  if (String(a.dh || "").trim() && !dh) return ctx.toast(`I couldn't read the drawer heights "${a.dh}". Write them like 150, 200.`);
  spec.drawerHeights = dh || [];
  delete spec.dhText;
  const err = checkSpec(spec, [a.width], [front], fmt);
  if (err) return ctx.toast(err);
  try {
    const kit = toolkit(ctx);
    // build the new one first, so a failure leaves the old one alone
    const fresh = await buildCabinet(kit, spec, s.frame3);
    await kit.run({ cmd: "delete", ids: [id] });
    ctx.select({ groups: [fresh] });
    ctx.toast(`Rebuilt the ${KIND_NAME[kind].toLowerCase()}.`);
  } catch (e) {
    ctx.toast("Couldn't rebuild the cabinet: " + e.message);
  }
});

// "Cabinet builder: sample kitchen": a 3 m run of base cabinets (a door cabinet, a sink base, a drawer stack, a double
// door), a countertop with an end panel, and wall cabinets above.
sketchcraft.command("cabinet-sample", async (ctx) => {
  const kit = toolkit(ctx);
  const common = { t: 0.018, back: 0.006, frame: false, reveal: 0.003, color: "Warm white", shelves: 1, drawers: 3, drawerHeights: [0.15] };
  const line = { at: [0, 0], dir: [1, 0] };
  try {
    const t0 = Date.now();
    const base = await buildRun(
      kit,
      { ...common, kind: "base", ...DEFAULTS.base, mount: 0 },
      [{ width: 0.6, front: "door" }, { width: 0.9, front: "sink" }, { width: 0.6, front: "drawers" }, { width: 0.9, front: "door" }],
      line,
      { counter: true, overhang: 0.025, ends: "Right end" },
    );
    const wall = await buildRun(
      kit,
      { ...common, kind: "wall", ...DEFAULTS.wall, color: "Warm white", drawerHeights: [] },
      [{ width: 0.6, front: "door" }, { width: 0.9, front: "door2" }, { width: 0.6, front: "open" }, { width: 0.9, front: "door" }],
      line,
      { counter: false, overhang: 0, ends: "None" },
    );
    ctx.select({ groups: [...base, ...wall] });
    ctx.toast(`A 3 m kitchen run in ${((Date.now() - t0) / 1000).toFixed(1)} s: base cabinets with a sink base and a drawer stack, a countertop, an end panel and wall cabinets. Pick a cabinet and use Cabinet builder: edit cabinet…`);
  } catch (e) {
    ctx.toast("Couldn't make the sample: " + e.message);
  }
});
