// Edges to tubes: select edges, arcs or curves and get a solid round or square tube along each run of connected
// edges: pipes, handrails, wires, cables, frames. Corners can be mitred (one tube through the bends) or every edge a
// separate piece; the ends can be open, capped or rounded. The tubes are built straight from rings of points (no
// engine sweep), each one a closed shell, so the model checker reads them as solid. One Undo takes the lot away.
//
// A second command, "Edges to tubes: sample rail", draws a bent run, an arc and a stair rail path to try it on.

const MAX_RUN_EDGES = 500; // edges in one run (a chain with no branches)
const MAX_EDGES = 1500; // edges in one go
const MAX_FACES = 60000; // faces in one go
const TURN_LIMIT = 135; // degrees: a sharper bend than this ends the tube there (and a new one starts)
const KEY = 1e6;

sketchcraft.command("edges-to-tubes", async (ctx) => {
  const edges = (ctx.selection && ctx.selection.edges) || [];
  if (!edges.length) return ctx.toast("Select the edges (lines, arcs, curves) to make tubes along first.");
  if (edges.length > MAX_EDGES) return ctx.toast(`That is ${edges.length} edges; the most in one go is ${MAX_EDGES}. Select fewer.`);

  // where each edge runs
  const segs = [];
  for (const id of edges) {
    const r = await ctx.run({ cmd: "path_points", path: [id] });
    if (r.ok && r.points && r.points.length >= 2 && r.length > 1e-9) segs.push({ id, a: r.points[0], b: r.points[1] });
  }
  if (!segs.length) return ctx.toast("Those edges have no length.");
  const runs = findRuns(segs);
  const longest = Math.max(...runs.map((r) => r.edges.length));
  if (longest > MAX_RUN_EDGES) return ctx.toast(`One run has ${longest} edges; the most in a run is ${MAX_RUN_EDGES}. Select fewer, or a coarser curve.`);

  const fmt = lengthFormatter(ctx.units);
  const a = await ctx.ask({
    title: "Edges to tubes",
    text: `${segs.length} ${segs.length === 1 ? "edge" : "edges"} in ${runs.length} ${runs.length === 1 ? "run" : "runs"}. One Undo takes the tubes away again.`,
    ok: "Make tubes",
    fields: [
      { id: "shape", label: "Shape", type: "choice", options: ["Round", "Square"], value: "Round", section: "Tube" },
      { id: "diameter", label: "Diameter", type: "length", value: 0.05, min: 0.002, max: 5, hint: "Round tubes" },
      { id: "width", label: "Width", type: "length", value: 0.05, min: 0.002, max: 5, hint: "Square tubes: across (level where the run is level)" },
      { id: "height", label: "Height", type: "length", value: 0.05, min: 0.002, max: 5, hint: "Square tubes: up and down" },
      { id: "sides", label: "Sides around", type: "number", value: 16, min: 6, max: 48, hint: "Round tubes: more is smoother" },
      { id: "corners", label: "Corners", type: "choice", options: ["Mitred (joined)", "Separate pieces"], value: "Mitred (joined)", section: "Joints and ends" },
      { id: "ends", label: "Ends", type: "choice", options: ["Capped", "Open", "Rounded"], value: "Capped", hint: "Rounded needs a round tube (square ones are capped)" },
      { id: "grouping", label: "Groups", type: "choice", options: ["Each run in its own group", "All in one group"], value: "Each run in its own group", section: "Result" },
      { id: "remove", label: "Remove the original edges", type: "check", value: false },
    ],
  });
  if (!a) return;
  const square = a.shape === "Square";
  const o = {
    square,
    w: square ? a.width : a.diameter,
    h: square ? a.height : a.diameter,
    n: Math.max(6, Math.min(48, Math.round(a.sides))),
    mitred: a.corners !== "Separate pieces",
    ends: a.ends === "Open" ? "open" : a.ends === "Rounded" && !square ? "rounded" : "capped",
  };

  // the tubes: faces as lists of points, run by run, before anything is built. With mitred corners a run is one tube
  // (or a few, where it bends back sharper than TURN_LIMIT); as separate pieces every edge is a tube of its own.
  const built = [];
  let faces = 0;
  for (const run of runs) {
    const pieces = o.mitred ? mitrePieces(run) : run.edges.map((e) => ({ pts: [e.from, e.to], closed: false }));
    const lists = pieces.map((pc) => tubeFaces(pc.pts, pc.closed, o)).filter((l) => l.length);
    faces += lists.reduce((t, l) => t + l.length, 0);
    if (faces > MAX_FACES) return ctx.toast(`That would be more than ${MAX_FACES} faces; use fewer edges or fewer sides.`);
    built.push(o.mitred ? { whole: lists.flat(), tubes: lists.length } : { pieces: lists, tubes: lists.length });
  }
  if (!faces) return ctx.toast("Couldn't make a tube along those edges.");

  // Each tube is a closed shell of its own. Tubes that share a group could share a face (two pieces end to end have the
  // same cap), so separate pieces are a group each, inside the run's group.
  const one = a.grouping === "All in one group";
  let failed = 0;
  let broke = null;
  const put = async (list) => {
    for (let i = 0; i < list.length && !broke; i += 20000) {
      const chunk = list.slice(i, i + 20000);
      const r = await ctx.run({ cmd: "polygons", items: chunk, exact: true });
      if (!r.ok) broke = r.error || "the engine refused";
      else failed += r.failed || 0;
    }
  };
  const inGroup = async (name, fn) => {
    if (broke) return;
    const g = await ctx.run({ cmd: "begin_group", name });
    if (!g.ok) {
      broke = g.error || "couldn't start a group";
      return;
    }
    await fn();
    await ctx.run({ cmd: "end_group" });
  };
  const buildRun = async (b, k) => {
    const name = built.length === 1 && !one ? "Tube" : `Tube ${k}`;
    await inGroup(name, async () => {
      if (b.whole) return put(b.whole);
      let j = 0;
      for (const list of b.pieces) {
        j++;
        await inGroup(b.pieces.length === 1 ? "Piece" : `Piece ${j}`, () => put(list));
      }
    });
  };
  const all = async () => {
    let k = 0;
    for (const b of built) await buildRun(b, ++k);
  };
  if (one) await inGroup("Tubes", all);
  else await all();
  if (broke) return ctx.toast("Couldn't build the tubes: " + broke);
  if (a.remove) await ctx.run({ cmd: "delete", ids: segs.map((s) => s.id) });
  const tubes = built.reduce((t, b) => t + b.tubes, 0);
  ctx.toast(`Made ${tubes} ${tubes === 1 ? "tube" : "tubes"} (${fmt(o.w)} across)` + (failed ? `; ${failed} faces could not be built` : "") + ".");
});

sketchcraft.command("edges-to-tubes-sample", async (ctx) => {
  // a bent run, an arc and a stair rail path, drawn as plain lines, ready to select
  await ctx.run({ cmd: "line", points: [[0, 0, 1], [3, 0, 1], [3, 2, 1], [5, 2, 1.8]] });
  await ctx.run({ cmd: "arc", start: [0, 4, 1], end: [4, 4, 1], bulge: 1, segments: 20 });
  await ctx.run({ cmd: "line", points: [[0, 8, 1], [1, 8, 1], [3.4, 8, 2.2], [4.4, 8, 2.2]] });
  ctx.toast("Select the lines (Ctrl+A), then File › Plugins › Edges to tubes…");
});

// ---- runs ----------------------------------------------------------------------------------------------------------

/** Connected edges split into runs: chains that go on until they reach a loose end or a junction (3 or more edges),
 * and closed loops. Each run is { edges: [{ id, from, to }], closed }, in order, each edge turned the way the run goes. */
function findRuns(segs) {
  const key = (p) => `${Math.round(p[0] * KEY)},${Math.round(p[1] * KEY)},${Math.round(p[2] * KEY)}`;
  const at = new Map();
  const add = (k, i) => {
    if (!at.has(k)) at.set(k, []);
    at.get(k).push(i);
  };
  segs.forEach((s, i) => {
    add(key(s.a), i);
    add(key(s.b), i);
  });
  const used = new Array(segs.length).fill(false);
  const runs = [];
  const walk = (i0, startKey) => {
    const edges = [];
    let i = i0;
    let k = startKey;
    for (;;) {
      used[i] = true;
      const s = segs[i];
      const fwd = key(s.a) === k;
      edges.push({ id: s.id, from: fwd ? s.a : s.b, to: fwd ? s.b : s.a });
      k = key(fwd ? s.b : s.a);
      const here = at.get(k);
      if (here.length !== 2) return { edges, closed: false };
      const next = here.find((j) => j !== i && !used[j]);
      if (next === undefined) return { edges, closed: here.some((j) => j !== i) && k === startKey };
      i = next;
    }
  };
  // open runs start at a loose end or a junction
  for (const [k, list] of at) {
    if (list.length === 2) continue;
    for (const i of list) if (!used[i]) runs.push(walk(i, k));
  }
  // what is left are closed loops
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue;
    const r = walk(i, key(segs[i].a));
    r.closed = r.edges.length > 2 && key(r.edges[r.edges.length - 1].to) === key(r.edges[0].from);
    runs.push(r);
  }
  return runs;
}

/** A run's points, with straight-through points dropped, split where it bends back sharper than TURN_LIMIT. */
function mitrePieces(run) {
  let pts = [run.edges[0].from, ...run.edges.map((e) => e.to)];
  if (run.closed) pts.pop();
  // drop points the path passes straight through
  const keep = [];
  const m = pts.length;
  for (let i = 0; i < m; i++) {
    if (!run.closed && (i === 0 || i === m - 1)) {
      keep.push(pts[i]);
      continue;
    }
    const p = pts[(i + m - 1) % m];
    const q = pts[i];
    const r = pts[(i + 1) % m];
    if (turnDeg(sub(q, p), sub(r, q)) > 0.05) keep.push(q);
  }
  pts = keep;
  if (pts.length < 2) return [];
  if (run.closed && pts.length < 3) return [{ pts: [...pts], closed: false }];
  // a loop that has a sharp corner is cut open there; an open path is cut at each sharp corner
  const n = pts.length;
  const sharp = [];
  for (let i = 0; i < n; i++) {
    if (!run.closed && (i === 0 || i === n - 1)) continue;
    if (turnDeg(sub(pts[i], pts[(i + n - 1) % n]), sub(pts[(i + 1) % n], pts[i])) > TURN_LIMIT) sharp.push(i);
  }
  if (!sharp.length) return [{ pts, closed: run.closed }];
  const pieces = [];
  if (run.closed) {
    const rot = pts.slice(sharp[0]).concat(pts.slice(0, sharp[0]));
    const cuts = sharp.map((s) => (s - sharp[0] + n) % n);
    cuts.push(n);
    for (let c = 0; c < cuts.length - 1; c++) pieces.push({ pts: rot.slice(cuts[c], cuts[c + 1] + 1).concat(c === cuts.length - 2 ? [rot[0]] : []), closed: false });
    return pieces.filter((p) => p.pts.length >= 2);
  }
  let from = 0;
  for (const s of [...sharp, n - 1]) {
    pieces.push({ pts: pts.slice(from, s + 1), closed: false });
    from = s;
  }
  return pieces.filter((p) => p.pts.length >= 2);
}

// ---- geometry ------------------------------------------------------------------------------------------------------

/** The faces (each a list of points) of one tube along `pts`, a closed shell, wound so every face looks outward. */
function tubeFaces(pts, closed, o) {
  const w = [];
  for (const p of pts) if (!w.length || dist(w[w.length - 1], p) > 1e-9) w.push(p);
  if (closed && w.length > 2 && dist(w[0], w[w.length - 1]) < 1e-9) w.pop();
  if (w.length < 2 || (closed && w.length < 3)) return [];
  const m = w.length;
  const seg = (i) => norm(sub(w[(i + 1) % m], w[i]));
  const nseg = closed ? m : m - 1;
  // the plane through a point of the path that two pieces meet in (a mitre); the end of an open path is square
  const plane = (k) => {
    if (closed) return norm(add(seg((k + m - 1) % m), seg(k % m)));
    if (k === 0) return seg(0);
    if (k === m - 1) return seg(m - 2);
    return norm(add(seg(k - 1), seg(k)));
  };
  const project = (ring, dir, origin, n) =>
    ring.map((p) => {
      const t = dot(sub(origin, p), n) / dot(dir, n);
      return add(p, mul(dir, t));
    });

  const d0 = seg(0);
  const prof = profile(w[0], d0, o);
  const rings = [closed ? project(prof, d0, w[0], plane(0)) : prof];
  for (let k = 0; k < nseg; k++) {
    const next = (k + 1) % m;
    rings.push(project(rings[rings.length - 1], seg(k), w[next], plane(next)));
  }
  if (closed) {
    // after going all the way round the last ring must be the first; on a path that is not flat it can come back turned
    const last = rings.pop();
    let off = 0;
    for (let i = 0; i < last.length; i++) off = Math.max(off, dist(last[i], rings[0][i]));
    if (off > 1e-7) return tubeFaces([...w, w[0]], false, o);
  }

  const out = [];
  const np = rings[0].length;
  const steps = closed ? rings.length : rings.length - 1;
  for (let k = 0; k < steps; k++) {
    const r0 = rings[k];
    const r1 = rings[(k + 1) % rings.length];
    for (let i = 0; i < np; i++) {
      const j = (i + 1) % np;
      out.push([r0[i], r0[j], r1[j], r1[i]]);
    }
  }
  if (!closed && o.ends !== "open") {
    const first = rings[0];
    const last = rings[rings.length - 1];
    if (o.ends === "capped") {
      out.push(first.slice().reverse());
      out.push(last.slice());
    } else {
      const r = o.w / 2;
      dome(out, first, w[0], neg(d0), r, true);
      dome(out, last, w[m - 1], seg(m - 2), r, false);
    }
  }
  return out;
}

/** A half sphere on a tube's end ring `ring` (round tubes), pointing along `dir`. `flip`: the ring runs the other way round about `dir`. */
function dome(out, ring, centre, dir, r, flip) {
  const levels = Math.max(2, Math.min(6, Math.round(ring.length / 4)));
  let below = ring;
  const np = ring.length;
  for (let l = 1; l <= levels; l++) {
    const phi = (l / levels) * (Math.PI / 2);
    const above =
      l === levels
        ? null
        : ring.map((p) => add(add(centre, mul(sub(p, centre), Math.cos(phi))), mul(dir, r * Math.sin(phi))));
    const apex = add(centre, mul(dir, r));
    for (let i = 0; i < np; i++) {
      const j = (i + 1) % np;
      const f = above ? [below[i], below[j], above[j], above[i]] : [below[i], below[j], apex];
      out.push(flip ? f.slice().reverse() : f);
    }
    below = above;
  }
}

/** The tube's outline standing square to `d` at `c`: points going counter-clockwise about `d`. */
function profile(c, d, o) {
  // e1 level (across), e2 up-ish (e1 x e2 = d)
  let e1 = cross([0, 0, 1], d);
  if (Math.hypot(e1[0], e1[1], e1[2]) < 1e-6) e1 = [1, 0, 0];
  e1 = norm(e1);
  const e2 = cross(d, e1);
  const at = (x, y) => add(c, add(mul(e1, x), mul(e2, y)));
  if (o.square) {
    const hw = o.w / 2;
    const hh = o.h / 2;
    return [at(hw, -hh), at(hw, hh), at(-hw, hh), at(-hw, -hh)];
  }
  const r = o.w / 2;
  const pts = [];
  for (let i = 0; i < o.n; i++) {
    const t = (2 * Math.PI * i) / o.n;
    pts.push(at(r * Math.cos(t), r * Math.sin(t)));
  }
  return pts;
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const neg = (a) => [-a[0], -a[1], -a[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const norm = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
/** The angle in degrees between two directions (0: straight on). */
function turnDeg(a, b) {
  const la = Math.hypot(a[0], a[1], a[2]);
  const lb = Math.hypot(b[0], b[1], b[2]);
  if (la < 1e-12 || lb < 1e-12) return 0;
  return (Math.acos(Math.max(-1, Math.min(1, dot(a, b) / (la * lb)))) * 180) / Math.PI;
}

/** Meters as text in the model's units. */
function lengthFormatter(units) {
  const u = { mm: [1000, "mm", 0], cm: [100, "cm", 1], ft: [3.280839895, "ft", 2], in: [39.37007874, "in", 1], m: [1, "m", 3] }[units] || [1, "m", 3];
  return (m) => `${parseFloat((m * u[0]).toFixed(u[2]))} ${u[1]}`;
}
