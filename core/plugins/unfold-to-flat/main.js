// Unfold to flat: select connected faces (a box, a roof, a lampshade, a duct) or a group, and get them laid flat on the
// ground beside the model as a net, for cutting patterns, cardboard models, papercraft and sheet metal.
//
// Faces are unfolded along the edges they share. Where a net would run over itself, it is cut there and carried on as
// another piece. Each piece is a group of its own, the pieces are laid out without touching, the folds are marked with
// dashed lines and the cut edges can get glue tabs. The model itself is not changed, and one Undo removes the net.
//
// A second command, "Unfold to flat: sample", draws a hip roof to try it on.

const MAX_FACES = 1500;
const KEY = 1e5;
const EPS = 1e-9;

sketchcraft.command("unfold-to-flat", async (ctx) => {
  const sel = ctx.selection || {};
  const wantFaces = new Set(sel.faces || []);
  const groups = sel.groups || [];
  if (!wantFaces.size && !groups.length) {
    return ctx.toast(sel.instances && sel.instances.length ? "Select faces or a group (a component can be exploded or made unique first)." : "Select the faces to unfold, or a group, first.");
  }

  // the faces, as outlines in meters
  const all = await ctx.run({ cmd: "faces", outlines: true });
  if (!all.ok) return ctx.toast("Couldn't read the faces: " + (all.error || ""));
  const inGroups = new Set(groups);
  const picked = (all.faces || []).filter((f) => wantFaces.has(f.id) || (f.group != null && inGroups.has(f.group)));
  if (!picked.length) return ctx.toast("There are no faces in that selection.");
  if (picked.length > MAX_FACES) return ctx.toast(`That is ${picked.length} faces; the most to unfold in one go is ${MAX_FACES}.`);

  const fmt = lengthFormatter(ctx.units);
  const a = await ctx.ask({
    title: "Unfold to flat",
    text: `${picked.length} ${picked.length === 1 ? "face" : "faces"} will be laid flat on the ground beside the model. The model is not changed.`,
    ok: "Unfold",
    fields: [
      { id: "tabs", label: "Glue tabs on cut edges", type: "check", value: true, section: "Pieces" },
      { id: "tab", label: "Tab size", type: "length", value: 0.02, min: 0.002, max: 0.5, hint: "How far a glue tab reaches out" },
      { id: "folds", label: "Dash the fold lines", type: "check", value: true },
      { id: "gap", label: "Space between pieces", type: "length", value: 0.03, min: 0.001, max: 2 },
      { id: "thickness", label: "Sheet thickness", type: "length", value: 0, min: 0, max: 0.5, hint: "0 leaves flat faces; more makes each piece a solid sheet, for the cut list", section: "Result" },
    ],
  });
  if (!a) return;

  const net = unfold(picked, { tabs: a.tabs, tab: a.tab });
  if (!net.islands.length) return ctx.toast("Couldn't unfold those faces (no face with an area).");
  const placed = layOut(net.islands, a.gap, origin(picked, a.gap));

  // build: a group for each piece
  let k = 0;
  const rows = [];
  const dashed = [];
  let pieceCount = 0;
  for (const isl of placed) {
    k++;
    const g = await ctx.run({ cmd: "begin_group", name: `Piece ${k}` });
    if (!g.ok) return ctx.toast("Couldn't start a group: " + (g.error || ""));
    const items = [];
    for (const f of isl.faces) items.push(f.outer);
    for (const t of isl.tabs) items.push(t);
    const r = await ctx.run({ cmd: "polygons", items });
    if (!r.ok) {
      await ctx.run({ cmd: "end_group" });
      return ctx.toast("Couldn't build a piece: " + (r.error || ""));
    }
    // holes: a loop drawn inside a face cuts a hole there; the face it leaves in the hole goes
    const holes = [];
    for (const f of isl.faces) for (const h of f.holes) holes.push(h);
    if (holes.length) {
      const hr = await ctx.run({ cmd: "polygons", items: holes });
      const fill = ((hr.ok && hr.faces) || []).filter((x) => x != null);
      if (fill.length) await ctx.run({ cmd: "delete", ids: fill });
    }
    if (a.folds) {
      const ids = [];
      for (const [p, q] of isl.folds) {
        const l = await ctx.run({ cmd: "line", points: [p, q] });
        if (l.ok && l.edges) ids.push(...l.edges);
      }
      if (ids.length) await ctx.run({ cmd: "edge_style", ids, line: "dashed" });
    }
    await ctx.run({ cmd: "end_group" });
    if (a.thickness > 0) await ctx.run({ cmd: "thicken", group: g.group, distance: a.thickness });
    pieceCount++;
    rows.push([`Piece ${k}`, String(isl.faces.length), `${fmt(isl.w)} × ${fmt(isl.h)}`, area(isl.area)]);
  }

  const total = net.area;
  ctx.toast(`Unfolded ${picked.length} ${picked.length === 1 ? "face" : "faces"} into ${pieceCount} ${pieceCount === 1 ? "piece" : "pieces"}.`);
  ctx.show({
    title: "Unfold to flat",
    text:
      `${picked.length} ${picked.length === 1 ? "face" : "faces"} (${area(total)}) laid flat as ${pieceCount} ${pieceCount === 1 ? "piece" : "pieces"}, ` +
      `${area(placed.reduce((t, i) => t + i.area, 0))} in all${a.tabs ? ", not counting the glue tabs" : ""}. ` +
      `The folds are dashed; the pieces are groups, so the Cut list can read them.`,
    table: { columns: ["Piece", "Faces", "Size", "Area"], rows },
  });
});

sketchcraft.command("unfold-to-flat-sample", async (ctx) => {
  // a hip roof over a 6 x 4 m plan: two sloping trapezoids and two sloping triangles, in a group, to select and unfold
  const g = await ctx.run({ cmd: "begin_group", name: "Hip roof" });
  if (!g.ok) return ctx.toast("Couldn't draw the sample.");
  const A = [0, 0, 3], B = [6, 0, 3], C = [6, 4, 3], D = [0, 4, 3];
  const R1 = [2, 2, 4.5], R2 = [4, 2, 4.5];
  const r = await ctx.run({ cmd: "polygons", items: [[A, B, R2, R1], [B, C, R2], [C, D, R1, R2], [D, A, R1]] });
  await ctx.run({ cmd: "end_group" });
  if (!r.ok) return ctx.toast("Couldn't draw the sample: " + (r.error || ""));
  ctx.toast("Click the roof, then File › Plugins › Unfold to flat…");
});

// ---- the working-out (plain functions, no engine) -----------------------------------------------------------------

/**
 * The faces unfolded into pieces. Each island is { faces: [{ id, outer, holes }], folds: [[p, q]], tabs: [polygon] } in
 * 2D (lists of [x, y]); the layout turns them into 3D later.
 */
function unfold(picked, opt) {
  const faces = [];
  let total = 0;
  for (const f of picked) {
    const pts = f.outer.map((p) => p.slice());
    const n = newell(pts);
    const ar = Math.hypot(n[0], n[1], n[2]) / 2;
    if (ar < 1e-10 || pts.length < 3) continue;
    total += ar;
    faces.push({ id: f.id, pts, holes: (f.inner || []).filter((h) => h.length >= 3), area: ar });
  }
  const key = (p) => `${Math.round(p[0] * KEY)},${Math.round(p[1] * KEY)},${Math.round(p[2] * KEY)}`;
  // which faces use each edge, and the way round
  const ends = new Map();
  faces.forEach((f, i) => {
    const m = f.pts.length;
    f.keys = f.pts.map(key);
    for (let j = 0; j < m; j++) {
      const a = f.keys[j];
      const b = f.keys[(j + 1) % m];
      const k = a < b ? `${a}|${b}` : `${b}|${a}`;
      if (!ends.has(k)) ends.set(k, []);
      ends.get(k).push({ face: i, j });
    }
  });
  // an edge two faces share is a hinge; one a third face joins (or one face alone has) is not
  const hinges = [];
  const hingeAt = new Map();
  for (const [k, list] of ends) {
    if (list.length !== 2 || list[0].face === list[1].face) continue;
    const [u, v] = list;
    const fu = faces[u.face];
    const fv = faces[v.face];
    const a = fu.pts[u.j];
    const b = fu.pts[(u.j + 1) % fu.pts.length];
    const nu = norm(newell(fu.pts));
    const nv = norm(newell(fv.pts));
    // the sharper the fold the later it is made (so a flat roof joins before a box's corners)
    const same = fu.keys[u.j] === fv.keys[v.j]; // both go the same way round the edge: wound against each other
    const dot = (same ? -1 : 1) * (nu[0] * nv[0] + nu[1] * nv[1] + nu[2] * nv[2]);
    const angle = Math.acos(Math.max(-1, Math.min(1, dot)));
    const h = { k, u, v, a, b, angle, len: dist(a, b) };
    hinges.push(h);
    hingeAt.set(k, h);
  }
  const around = faces.map(() => []);
  for (const h of hinges) {
    around[h.u.face].push(h);
    around[h.v.face].push(h);
  }

  const done = new Array(faces.length).fill(false);
  const islands = [];
  // how big a face is, for the grid that finds near neighbours
  const cell = Math.max(1e-6, (faces.reduce((t, f) => t + Math.sqrt(f.area), 0) / faces.length) * 2);
  const order = faces.map((_, i) => i).sort((p, q) => faces[q].area - faces[p].area || p - q);
  for (const seed of order) {
    if (done[seed]) continue;
    const isl = { faces: [], folds: [], joined: new Set(), tabs: [], area: 0, grid: new Grid(cell) };
    islands.push(isl);
    place(isl, faces, seed, null, null, done);
    // grow: the flattest fold first, longer edges before shorter
    const open = [];
    const push = (fi) => {
      for (const h of around[fi]) {
        const other = h.u.face === fi ? h.v.face : h.u.face;
        if (!done[other]) open.push({ h, from: fi, to: other });
      }
      open.sort((p, q) => q.h.angle - p.h.angle || p.h.len - q.h.len); // the best is last
    };
    push(seed);
    while (open.length) {
      const c = open.pop();
      if (done[c.to]) continue;
      const tryIt = attach(isl, faces, c);
      if (tryIt) {
        place(isl, faces, c.to, c, tryIt, done);
        push(c.to);
      }
    }
  }
  if (opt.tabs) for (const isl of islands) addTabs(isl, faces, hingeAt, opt.tab);
  for (const isl of islands) isl.area = isl.faces.reduce((t, f) => t + f.area, 0);
  return { islands, area: total };
}

/** Record face `fi` in the island with its 2D outline. `c` is how it hangs on a face already there, `m` its mapping. */
function place(isl, faces, fi, c, m, done) {
  const f = faces[fi];
  let rec;
  if (!c) {
    // the first face lies in its own plane, from its first edge
    const pts = f.pts;
    const n = norm(newell(pts));
    const e = norm(sub(pts[1], pts[0]));
    const w = cross(n, e);
    rec = { fi, flip: false, map: { O: pts[0], e, w, o: [0, 0], e2: [1, 0] } };
  } else {
    rec = { fi, flip: m.flip, map: m.map, parent: c.from, hinge: c.h };
    isl.joined.add(c.h.k);
    isl.folds.push(null); // filled in below
  }
  rec.eff = rec.flip ? f.pts.slice().reverse() : f.pts;
  rec.outer = rec.eff.map((p) => to2d(rec.map, p));
  rec.holes = f.holes.map((h) => h.map((p) => to2d(rec.map, p)));
  rec.id = f.id;
  rec.area = f.area;
  isl.faces.push(rec);
  isl.grid.add(rec.outer, rec);
  done[fi] = true;
  if (c) {
    const ends2 = [to2d(rec.map, c.h.a), to2d(rec.map, c.h.b)];
    isl.folds[isl.folds.length - 1] = ends2;
  }
}

/** The mapping for the face `c.to` hung on `c.from` over hinge `c.h`, or null if it would run over a face already there. */
function attach(isl, faces, c) {
  const parent = isl.faces.find((r) => r.fi === c.from);
  const g = faces[c.to];
  const { h } = c;
  // the edge in the parent's effective way round: P to Q
  const pi = parent.eff;
  let P = null;
  let Q = null;
  for (let j = 0; j < pi.length; j++) {
    const x = pi[j];
    const y = pi[(j + 1) % pi.length];
    if ((same3(x, h.a) && same3(y, h.b)) || (same3(x, h.b) && same3(y, h.a))) {
      P = x;
      Q = y;
      break;
    }
  }
  if (!P) return null;
  // the other face must go round it from Q to P; if it goes the same way it is turned over
  const gj = g.pts;
  let flip = false;
  for (let j = 0; j < gj.length; j++) {
    const x = gj[j];
    const y = gj[(j + 1) % gj.length];
    if (same3(x, P) && same3(y, Q)) flip = true;
  }
  const eff = flip ? gj.slice().reverse() : gj;
  const n = norm(newell(eff));
  const e = norm(sub(Q, P));
  const w = cross(n, e);
  const p2 = to2d(parent.map, P);
  const q2 = to2d(parent.map, Q);
  const l = Math.hypot(q2[0] - p2[0], q2[1] - p2[1]) || 1;
  const e2 = [(q2[0] - p2[0]) / l, (q2[1] - p2[1]) / l];
  const map = { O: P, e, w, o: p2, e2 };
  const outer = eff.map((p) => to2d(map, p));
  for (const [poly, r] of isl.grid.near(outer)) if (r.fi !== c.from && overlaps(outer, poly)) return null;
  // the parent itself must lie on the other side of the hinge (it does, by the way round; guard against a bad face)
  return { map, flip };
}

/** Glue tabs on cut edges: an edge two faces share that the net did not fold. One side gets the tab. */
function addTabs(isl, faces, hingeAt, size) {
  const made = [];
  const tabGrid = new Grid(isl.grid.cell);
  for (const r of isl.faces) {
    const m = r.eff.length;
    for (let j = 0; j < m; j++) {
      const P = r.eff[j];
      const Q = r.eff[(j + 1) % m];
      const ka = pointKey(P);
      const kb = pointKey(Q);
      const k = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      const h = hingeAt.get(k);
      if (!h || isl.joined.has(k)) continue;
      // one of the two faces carries the tab: the one that comes first
      const mine = r.fi;
      const other = h.u.face === mine ? h.v.face : h.u.face;
      if (other < mine) continue;
      const p2 = r.outer[j];
      const q2 = r.outer[(j + 1) % m];
      const len = Math.hypot(q2[0] - p2[0], q2[1] - p2[1]);
      if (len < 1e-6) continue;
      const e = [(q2[0] - p2[0]) / len, (q2[1] - p2[1]) / len];
      const out = [e[1], -e[0]]; // the face is on the left of its own edge, so out is the right
      for (let d = size; d > size / 8; d /= 2) {
        const s = Math.min(d * 0.7, len * 0.25);
        const tab = [p2, [p2[0] + out[0] * d + e[0] * s, p2[1] + out[1] * d + e[1] * s], [q2[0] + out[0] * d - e[0] * s, q2[1] + out[1] * d - e[1] * s], q2];
        if (isl.grid.near(tab).some(([poly]) => overlaps(tab, poly)) || tabGrid.near(tab).some(([poly]) => overlaps(tab, poly))) continue;
        made.push(tab);
        tabGrid.add(tab, null);
        break;
      }
    }
  }
  isl.tabs = made;
}

/** Turn each island and lay them out in rows: { faces: [{ outer (3D), holes (3D), area }], folds (3D), tabs (3D), w, h, area }. */
function layOut(islands, gap, at) {
  const boxed = islands.map((isl) => {
    const pts = [];
    for (const f of isl.faces) pts.push(...f.outer);
    for (const t of isl.tabs) pts.push(...t);
    const ang = bestAngle(pts);
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    const rot = (p) => [p[0] * c - p[1] * s, p[0] * s + p[1] * c];
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const p of pts) {
      const q = rot(p);
      x0 = Math.min(x0, q[0]);
      y0 = Math.min(y0, q[1]);
      x1 = Math.max(x1, q[0]);
      y1 = Math.max(y1, q[1]);
    }
    return { isl, rot, x0, y0, w: x1 - x0, h: y1 - y0 };
  });
  boxed.sort((p, q) => q.h - p.h);
  const total = boxed.reduce((t, b) => t + (b.w + gap) * (b.h + gap), 0);
  const rowWidth = Math.max(Math.max(...boxed.map((b) => b.w)), Math.sqrt(total * 1.6));
  let x = 0;
  let y = 0;
  let rowH = 0;
  const out = [];
  for (const b of boxed) {
    if (x > 0 && x + b.w > rowWidth) {
      x = 0;
      y += rowH + gap;
      rowH = 0;
    }
    const move = (p) => {
      const q = b.rot(p);
      return [at[0] + x + (q[0] - b.x0), at[1] + y + (q[1] - b.y0), 0];
    };
    out.push({
      faces: b.isl.faces.map((f) => ({ outer: f.outer.map(move), holes: f.holes.map((h) => h.map(move)), area: f.area })),
      folds: b.isl.folds.map(([p, q]) => [move(p), move(q)]),
      tabs: b.isl.tabs.map((t) => t.map(move)),
      w: b.w,
      h: b.h,
      area: b.isl.area,
    });
    x += b.w + gap;
    rowH = Math.max(rowH, b.h);
  }
  return out;
}

/** Where the net starts: east of the selection, level with its south edge. */
function origin(picked, gap) {
  let max = -Infinity;
  let min = Infinity;
  for (const f of picked) {
    for (const p of f.outer) {
      max = Math.max(max, p[0]);
      min = Math.min(min, p[1]);
    }
  }
  return [max + Math.max(0.5, gap * 10), min];
}

/** The turn (radians) that fits the points into the smallest box, trying each side of their hull. */
function bestAngle(pts) {
  const hull = convexHull(pts);
  let best = 0;
  let bestArea = Infinity;
  for (let i = 0; i < hull.length; i++) {
    const p = hull[i];
    const q = hull[(i + 1) % hull.length];
    const ang = -Math.atan2(q[1] - p[1], q[0] - p[0]);
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const r of hull) {
      const x = r[0] * c - r[1] * s;
      const y = r[0] * s + r[1] * c;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
    const ar = (x1 - x0) * (y1 - y0);
    // a long side along x, ties to the least turn
    if (ar < bestArea - 1e-12) {
      bestArea = ar;
      best = ang;
    }
  }
  // lay the longer side along x
  const c = Math.cos(best);
  const s = Math.sin(best);
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const r of hull) {
    const x = r[0] * c - r[1] * s;
    const y = r[0] * s + r[1] * c;
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return y1 - y0 > x1 - x0 ? best + Math.PI / 2 : best;
}

function convexHull(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [];
  for (const q of p) {
    while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop();
    lo.push(q);
  }
  const hi = [];
  for (const q of p.slice().reverse()) {
    while (hi.length >= 2 && cr(hi[hi.length - 2], hi[hi.length - 1], q) <= 0) hi.pop();
    hi.push(q);
  }
  lo.pop();
  hi.pop();
  return lo.concat(hi);
}

// ---- geometry --------------------------------------------------------------------------------------------------------

function to2d(m, p) {
  const d = [p[0] - m.O[0], p[1] - m.O[1], p[2] - m.O[2]];
  const qx = d[0] * m.e[0] + d[1] * m.e[1] + d[2] * m.e[2];
  const qy = d[0] * m.w[0] + d[1] * m.w[1] + d[2] * m.w[2];
  // turn onto the hinge: (1, 0) to e2, (0, 1) to its left
  return [m.o[0] + m.e2[0] * qx - m.e2[1] * qy, m.o[1] + m.e2[1] * qx + m.e2[0] * qy];
}

/** Do two polygons (lists of [x, y]) share area? Touching along an edge or at a point does not count. */
function overlaps(P, Q) {
  const tol = 1e-7;
  const a = boxOf(P);
  const b = boxOf(Q);
  if (a[2] <= b[0] + tol || b[2] <= a[0] + tol || a[3] <= b[1] + tol || b[3] <= a[1] + tol) return false;
  // edges that cross each other through their insides
  for (let i = 0; i < P.length; i++) {
    const p1 = P[i];
    const p2 = P[(i + 1) % P.length];
    for (let j = 0; j < Q.length; j++) {
      if (properCross(p1, p2, Q[j], Q[(j + 1) % Q.length])) return true;
    }
  }
  // one inside the other: a point well inside one that is inside the other
  const inner = (A, B) => {
    for (const p of interiorPoints(A)) if (strictlyInside(p, B)) return true;
    return false;
  };
  return inner(P, Q) || inner(Q, P);
}

/** A polygon's box [x0, y0, x1, y1], worked out once and kept on the polygon. */
function boxOf(P) {
  if (P.box) return P.box;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of P) {
    x0 = Math.min(x0, p[0]);
    y0 = Math.min(y0, p[1]);
    x1 = Math.max(x1, p[0]);
    y1 = Math.max(y1, p[1]);
  }
  P.box = [x0, y0, x1, y1];
  return P.box;
}

/** Polygons by the grid cells their boxes touch, so a new one is only compared with those near it. */
class Grid {
  constructor(cell) {
    this.cell = cell;
    this.cells = new Map();
  }
  range(P) {
    const b = boxOf(P);
    const c = this.cell;
    return [Math.floor(b[0] / c), Math.floor(b[1] / c), Math.floor(b[2] / c), Math.floor(b[3] / c)];
  }
  add(P, tag) {
    const [i0, j0, i1, j1] = this.range(P);
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > 400) {
      (this.big || (this.big = [])).push([P, tag]);
      return;
    }
    for (let i = i0; i <= i1; i++)
      for (let j = j0; j <= j1; j++) {
        const k = i + "," + j;
        if (!this.cells.has(k)) this.cells.set(k, []);
        this.cells.get(k).push([P, tag]);
      }
  }
  /** Every [polygon, tag] whose cells meet P's (some more than once, some not near at all if P is huge). */
  near(P) {
    const [i0, j0, i1, j1] = this.range(P);
    const seen = new Set();
    const out = [];
    const take = (e) => {
      if (!seen.has(e)) {
        seen.add(e);
        out.push(e);
      }
    };
    for (const e of this.big || []) take(e);
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > 400) {
      for (const list of this.cells.values()) for (const e of list) take(e);
      return out;
    }
    for (let i = i0; i <= i1; i++)
      for (let j = j0; j <= j1; j++) for (const e of this.cells.get(i + "," + j) || []) take(e);
    return out;
  }
}

function properCross(a, b, c, d) {
  const t = 1e-9;
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  const la = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const lc = Math.hypot(d[0] - c[0], d[1] - c[1]);
  const e1 = t * Math.max(la, 1e-9);
  const e2 = t * Math.max(lc, 1e-9);
  return ((o1 > e1 && o2 < -e1) || (o1 < -e1 && o2 > e1)) && ((o3 > e2 && o4 < -e2) || (o3 < -e2 && o4 > e2));
}
const orient = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

/** Points well inside a polygon: the middle of each ear's triangle, and of its corners' bisecting half-way points. */
function interiorPoints(P) {
  const pts = [];
  const n = P.length;
  const sgn = polyArea(P) >= 0 ? 1 : -1;
  for (let i = 0; i < n; i++) {
    const p = P[(i + n - 1) % n];
    const q = P[i];
    const r = P[(i + 1) % n];
    if (sgn * orient(p, q, r) <= 1e-12) continue; // a reflex or flat corner is not an ear
    const c = [(p[0] + q[0] + r[0]) / 3, (p[1] + q[1] + r[1]) / 3];
    if (strictlyInside(c, P)) pts.push(c);
    if (pts.length >= 6) break;
  }
  if (!pts.length) {
    const c = [P.reduce((t, p) => t + p[0], 0) / n, P.reduce((t, p) => t + p[1], 0) / n];
    pts.push(c);
  }
  return pts;
}

/** Inside a polygon and not on its boundary. */
function strictlyInside(p, P) {
  let inside = false;
  const n = P.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const a = P[i];
    const b = P[j];
    // on the boundary?
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l > 0) {
      const dd = Math.abs(orient(a, b, p)) / l;
      const along = ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / (l * l);
      if (dd < 1e-7 && along > -1e-9 && along < 1 + 1e-9) return false;
    }
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}
const polyArea = (P) => P.reduce((t, p, i) => t + (p[0] * P[(i + 1) % P.length][1] - P[(i + 1) % P.length][0] * p[1]), 0) / 2;

const pointKey = (p) => `${Math.round(p[0] * KEY)},${Math.round(p[1] * KEY)},${Math.round(p[2] * KEY)}`;
const same3 = (a, b) => pointKey(a) === pointKey(b);
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const norm = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
/** Newell's vector of a polygon: its normal times twice its area. */
function newell(pts) {
  let x = 0;
  let y = 0;
  let z = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    x += (p[1] - q[1]) * (p[2] + q[2]);
    y += (p[2] - q[2]) * (p[0] + q[0]);
    z += (p[0] - q[0]) * (p[1] + q[1]);
  }
  return [x, y, z];
}

function area(m2) {
  return `${parseFloat(m2.toFixed(m2 < 1 ? 4 : 3))} m²`;
}

/** Meters as text in the model's units. */
function lengthFormatter(units) {
  const u = { mm: [1000, "mm", 0], cm: [100, "cm", 1], ft: [3.280839895, "ft", 2], in: [39.37007874, "in", 1], m: [1, "m", 3] }[units] || [1, "m", 3];
  return (m) => `${parseFloat((m * u[0]).toFixed(u[2]))} ${u[1]}`;
}
