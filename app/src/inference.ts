// Inference ("snapping") engine: figures out what the cursor means in 3D.
// Priority: endpoint > center / origin > midpoint > guide point > axis from the last point >
// in line with two points hovered earlier (where their lines cross) > on an edge / guide /
// drawing axis > in line with one hovered point > on a face > on the ground (or the drawing plane).
import * as THREE from "three";
import type { FaceInfo, Scene } from "./engine";

export type Axis = 0 | 1 | 2;

export interface Snap {
  p: THREE.Vector3;
  /** a hovered point this one lines up with (draw a dotted line from it) */
  from?: THREE.Vector3;
  /** a second hovered point it lines up with, along `axis2`: `p` is where the two lines cross */
  from2?: THREE.Vector3;
  kind: "endpoint" | "center" | "origin" | "midpoint" | "guide-point" | "scan-point" | "axis" | "parallel" | "on-edge" | "extension" | "on-guide" | "face" | "ground" | "plane";
  label: string;
  axis?: Axis;
  axis2?: Axis;
  /** direction of the edge or guide we're on */
  along?: THREE.Vector3;
  face?: FaceInfo;
  /** the plane this point lies in (face normal, or up for the ground) */
  normal: THREE.Vector3;
  /** the edge a "parallel" or "extension" snap follows (#520), to show it */
  ref?: [THREE.Vector3, THREE.Vector3];
}

// Points the cursor recently rested on: you can line up with them later
// ("From Point" inference), like hovering a corner then drawing level with it.
const recent: THREE.Vector3[] = [];
function remember(p: THREE.Vector3) {
  if (recent.some((r) => r.distanceTo(p) < 1e-6)) return;
  recent.push(p.clone());
  if (recent.length > 4) recent.shift();
}
// Edges the cursor recently rested on (#520): drawing from a point, a direction parallel to one locks on ("Parallel
// to Edge", magenta, as in SketchUp), and past its ends the cursor can run along its line ("Edge Extension").
const recentEdges: [THREE.Vector3, THREE.Vector3][] = [];
function rememberEdge(a: THREE.Vector3, b: THREE.Vector3) {
  const same = (e: [THREE.Vector3, THREE.Vector3]) => (e[0].distanceTo(a) < 1e-6 && e[1].distanceTo(b) < 1e-6) || (e[0].distanceTo(b) < 1e-6 && e[1].distanceTo(a) < 1e-6);
  const i = recentEdges.findIndex(same);
  if (i >= 0) recentEdges.splice(i, 1);
  recentEdges.push([a.clone(), b.clone()]);
  if (recentEdges.length > 2) recentEdges.shift();
}
/** along one of the drawing axes (axis inference covers those already) */
const onAnAxis = (d: THREE.Vector3) => AXES.some((x) => Math.abs(Math.abs(d.dot(x)) - 1) < 1e-6);

export function forgetRecent() {
  recent.length = 0;
  recentEdges.length = 0;
}

/** Drop remembered points the model no longer has (#516): after an erase, an undo or a new model they were invisible
 *  things to line up with, so an empty view still had "From Point" snaps. Run when the scene changes. */
export function pruneRecent(s: Scene) {
  if (!recent.length && !recentEdges.length) return;
  const keep = (r: THREE.Vector3) => {
    const near = (x: number, y: number, z: number) => Math.abs(x - r.x) < 1e-6 && Math.abs(y - r.y) < 1e-6 && Math.abs(z - r.z) < 1e-6;
    const o = s.axes ? s.axes[0] : [0, 0, 0];
    if (near(o[0], o[1], o[2])) return true;
    const e = s.edges;
    for (let i = 0; i < e.length; i += 6) {
      if (near(e[i], e[i + 1], e[i + 2]) || near(e[i + 3], e[i + 4], e[i + 5])) return true;
      if (near((e[i] + e[i + 3]) / 2, (e[i + 1] + e[i + 4]) / 2, (e[i + 2] + e[i + 5]) / 2)) return true;
    }
    for (const g of s.guides ?? []) if (!g.dir && near(g.p[0], g.p[1], g.p[2])) return true;
    if (s.edgeList) for (const c of curveCenters(s)) if (near(c.x, c.y, c.z)) return true;
    return false;
  };
  const still = recent.filter(keep);
  recent.length = 0;
  recent.push(...still);
  const hasEdge = ([a, b]: [THREE.Vector3, THREE.Vector3]) => {
    const e = s.edges;
    const at = (i: number, p: THREE.Vector3) => Math.abs(e[i] - p.x) < 1e-6 && Math.abs(e[i + 1] - p.y) < 1e-6 && Math.abs(e[i + 2] - p.z) < 1e-6;
    for (let i = 0; i < e.length; i += 6) if ((at(i, a) && at(i + 3, b)) || (at(i, b) && at(i + 3, a))) return true;
    return false;
  };
  const edgesStill = recentEdges.filter(hasEdge);
  recentEdges.length = 0;
  recentEdges.push(...edgesStill);
}

export const AXIS_COLORS = [0xe5484d, 0x30a46c, 0x3e63dd];
const AXIS_NAMES = ["Red", "Green", "Blue"];
/** the drawing axes (red, green, blue); the Axes tool turns them */
export const AXES = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];

/** Point the drawing axes along red x and green y (blue follows). */
export function setDrawingAxes(x: THREE.Vector3, y: THREE.Vector3) {
  AXES[0].copy(x).normalize();
  AXES[1].copy(y).normalize();
  AXES[2].copy(AXES[0]).cross(AXES[1]).normalize();
}

/** Centers of the model's arcs and circles: the edges of one curve share an id, and
 * a curve whose points all sit at one distance from a center is round. Cached per scene. */
const centersOf = new WeakMap<Scene, THREE.Vector3[]>();
export function curveCenters(s: Scene): THREE.Vector3[] {
  const hit = centersOf.get(s);
  if (hit) return hit;
  const byCurve = new Map<number, THREE.Vector3[]>();
  for (const e of s.edgeList ?? []) {
    if (e.curve == null) continue;
    const pts = byCurve.get(e.curve) ?? [];
    for (const q of [e.a, e.b]) {
      const v = V(q);
      if (!pts.some((p) => p.distanceToSquared(v) < 1e-12)) pts.push(v);
    }
    byCurve.set(e.curve, pts);
  }
  const out: THREE.Vector3[] = [];
  for (const pts of byCurve.values()) {
    if (pts.length < 3) continue;
    const c = circumcenter(pts[0], pts[Math.floor(pts.length / 3)], pts[Math.floor((2 * pts.length) / 3)]);
    if (!c) continue;
    const r = c.distanceTo(pts[0]);
    if (r < 1e-6 || pts.some((p) => Math.abs(p.distanceTo(c) - r) > r * 0.01 + 1e-6)) continue;
    if (!out.some((o) => o.distanceToSquared(c) < 1e-12)) out.push(c);
  }
  centersOf.set(s, out);
  return out;
}

/** The center of the circle through three points (null if they're in a line). */
export function circumcenter(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3): THREE.Vector3 | null {
  const ab = b.clone().sub(a), ac = c.clone().sub(a);
  const n = ab.clone().cross(ac);
  const nn = n.lengthSq();
  if (nn < 1e-18) return null;
  const t = n.clone().cross(ab).multiplyScalar(ac.lengthSq()).add(ac.clone().cross(n).multiplyScalar(ab.lengthSq())).divideScalar(2 * nn);
  return a.clone().add(t);
}

export interface Pick {
  face: FaceInfo | null;
  owner: number;
  point: THREE.Vector3;
  distance: number;
  /** the scene triangle that was hit (not for the edit mesh) */
  tri?: number;
  /** a see-through picture (a reference image, a traced GIF's board) under the cursor, at the hit or right behind
   *  it in the same plane (the tracing drawn on it): what you draw there stays on it */
  sheet?: { origin: THREE.Vector3; normal: THREE.Vector3 };
}

export interface InferEnv {
  camera: THREE.Camera;
  rect: DOMRect;
  scene: Scene;
  pick: (e: { clientX: number; clientY: number }) => Pick | null;
  groundZ: number;
  /** the point-cloud point under the cursor, if any (snapping to scans) */
  cloudPoint?: (e: { clientX: number; clientY: number }) => THREE.Vector3 | null;
}

export interface InferOpts {
  anchor?: THREE.Vector3 | null;
  lock?: Axis | null;
  /** keep the result on this plane (second corner of a rectangle...) */
  plane?: { origin: THREE.Vector3; normal: THREE.Vector3 } | null;
}

function screen(env: InferEnv, p: THREE.Vector3) {
  const q = p.clone().project(env.camera);
  return { x: (q.x * 0.5 + 0.5) * env.rect.width, y: (-q.y * 0.5 + 0.5) * env.rect.height, behind: q.z > 1 };
}

export function rayFrom(env: { camera: THREE.Camera; rect: DOMRect }, e: { clientX: number; clientY: number }): THREE.Ray {
  const ndc = new THREE.Vector2(((e.clientX - env.rect.left) / env.rect.width) * 2 - 1, -((e.clientY - env.rect.top) / env.rect.height) * 2 + 1);
  const rc = new THREE.Raycaster();
  rc.setFromCamera(ndc, env.camera);
  return rc.ray;
}

/** Closest point on the infinite line (o, d) to the ray. */
export function closestOnLine(ray: THREE.Ray, o: THREE.Vector3, d: THREE.Vector3): THREE.Vector3 {
  const w0 = o.clone().sub(ray.origin);
  const b = d.dot(ray.direction);
  const den = d.lengthSq() - b * b;
  if (Math.abs(den) < 1e-9) return o.clone();
  const t = (b * ray.direction.dot(w0) - w0.dot(d)) / den;
  return o.clone().addScaledVector(d, t);
}

/** Where the lines (o1, d1) and (o2, d2) meet: null when they are parallel or pass each other.
 * The scene's points are rounded to 0.01 mm, so lines within a tenth of a millimetre meet. */
export function crossing(o1: THREE.Vector3, d1: THREE.Vector3, o2: THREE.Vector3, d2: THREE.Vector3): THREE.Vector3 | null {
  const w = o2.clone().sub(o1);
  const b = d1.dot(d2);
  const den = d1.lengthSq() * d2.lengthSq() - b * b;
  if (den < 1e-9) return null;
  const t = (w.dot(d1) * d2.lengthSq() - b * w.dot(d2)) / den;
  const u = (b * w.dot(d1) - w.dot(d2) * d1.lengthSq()) / den;
  const p = o1.clone().addScaledVector(d1, t);
  const q = o2.clone().addScaledVector(d2, u);
  return p.distanceTo(q) < 1e-4 ? p.add(q).multiplyScalar(0.5) : null;
}

export function infer(env: InferEnv, e: { clientX: number; clientY: number }, opts: InferOpts = {}): Snap {
  const s = env.scene;
  const mx = e.clientX - env.rect.left;
  const my = e.clientY - env.rect.top;
  const ray = rayFrom(env, e);
  const hit = env.pick(e);
  // over a see-through picture, its plane is the drawing plane: snaps off it (From Point toward the camera, the
  // tracing of the frame before under onion skin) pulled what you traced off the picture
  const onSheet = !opts.plane && !!hit?.sheet;
  const plane = opts.plane ?? hit?.sheet ?? null;
  const onPlane = (q: THREE.Vector3) => !plane || Math.abs(q.clone().sub(plane.origin).dot(plane.normal)) < 1e-3;
  // hidden behind the surface under the cursor? (distance along the view ray, with slack
  // so points on the edges of that very surface still count as visible)
  const visible = (q: THREE.Vector3) => !hit || q.clone().sub(ray.origin).dot(ray.direction) <= hit.distance * 1.02 + 0.15;
  const up = new THREE.Vector3(0, 0, 1);
  const planeN = plane?.normal ?? (hit?.face ? V(hit.face.normal) : up);

  // axis lock (Shift, arrow keys): the cursor rides that axis from the anchor
  const locked = opts.anchor && opts.lock != null ? { o: opts.anchor, k: opts.lock } : null;

  // points: endpoints, midpoints, guide points
  let best: { p: THREE.Vector3; d: number; kind: Snap["kind"]; label: string } | null = null;
  const consider = (q: THREE.Vector3, kind: Snap["kind"], label: string, radius: number) => {
    if (!onPlane(q) || !visible(q)) return;
    const sc = screen(env, q);
    if (sc.behind) return;
    const d = Math.hypot(sc.x - mx, sc.y - my);
    if (d < radius && (!best || d < best.d)) best = { p: q, d, kind, label };
  };
  const segs = s.edges;
  for (let i = 0; i < segs.length; i += 6) {
    const a = new THREE.Vector3(segs[i], segs[i + 1], segs[i + 2]);
    const b = new THREE.Vector3(segs[i + 3], segs[i + 4], segs[i + 5]);
    consider(a, "endpoint", "Endpoint", 12);
    consider(b, "endpoint", "Endpoint", 12);
  }
  // the centers of arcs and circles, and the model's origin
  if (!best) for (const c of curveCenters(s)) consider(c, "center", "Center", 12);
  if (!best) consider(s.axes ? V(s.axes[0]) : new THREE.Vector3(), "origin", "Origin", 12);
  if (!best) {
    for (let i = 0; i < segs.length; i += 6) {
      const a = new THREE.Vector3(segs[i], segs[i + 1], segs[i + 2]);
      const b = new THREE.Vector3(segs[i + 3], segs[i + 4], segs[i + 5]);
      consider(a.add(b).multiplyScalar(0.5), "midpoint", "Midpoint", 10);
    }
  }
  if (locked) {
    // still inferring while locked: a point under the cursor sets how far along
    // the axis, where it projects onto it (as SketchUp does), #253
    if (!best) for (const g of s.guides) if (!g.dir) consider(V(g.p), "guide-point", "Guide Point", 10);
    const along = AXES[locked.k];
    if (best) {
      const b = best as { p: THREE.Vector3; label: string };
      const q = locked.o.clone().addScaledVector(along, b.p.clone().sub(locked.o).dot(along));
      return { p: q, from: b.p.clone(), kind: "axis", axis: locked.k, label: `On ${AXIS_NAMES[locked.k]} Axis · ${b.label}`, normal: plane?.normal ?? up };
    }
    return { p: closestOnLine(ray, locked.o, along), kind: "axis", axis: locked.k, label: `On ${AXIS_NAMES[locked.k]} Axis`, normal: plane?.normal ?? up };
  }
  // a point of a scan (after the model's own points, before guides)
  if (!best && env.cloudPoint) {
    const q = env.cloudPoint(e);
    if (q && onPlane(q)) {
      remember(q);
      return { p: q, kind: "scan-point", label: "Scan Point", normal: planeN.clone(), face: hit?.face ?? undefined };
    }
  }
  if (!best) for (const g of s.guides) if (!g.dir) consider(V(g.p), "guide-point", "Guide Point", 10);
  if (best) {
    const b = best as { p: THREE.Vector3; kind: Snap["kind"]; label: string };
    if (b.kind === "endpoint" || b.kind === "midpoint" || b.kind === "center" || b.kind === "origin") remember(b.p);
    return { p: b.p.clone(), kind: b.kind, label: b.label, normal: planeN.clone(), face: hit?.face ?? undefined };
  }

  // axis inference from the last point
  if (opts.anchor) {
    let ax: { q: THREE.Vector3; d: number; k: Axis } | null = null;
    for (const k of [0, 1, 2] as Axis[]) {
      const q = closestOnLine(ray, opts.anchor, AXES[k]);
      if (!onPlane(q) || q.distanceTo(opts.anchor) < 1e-4) continue;
      const sc = screen(env, q);
      const d = Math.hypot(sc.x - mx, sc.y - my);
      if (d < 10 && (!ax || d < ax.d)) ax = { q, d, k };
    }
    if (ax) {
      // ...and level with a point hovered earlier?
      for (const r of recent) {
        const along = AXES[ax.k];
        const q = opts.anchor.clone().addScaledVector(along, r.clone().sub(opts.anchor).dot(along));
        if (q.distanceTo(r) < 1e-6 || !onPlane(q)) continue;
        const sc = screen(env, q);
        if (Math.hypot(sc.x - mx, sc.y - my) < 9) return { p: q, from: r.clone(), kind: "axis", axis: ax.k, label: `On ${AXIS_NAMES[ax.k]} Axis · From Point`, normal: plane?.normal ?? up };
      }
      return { p: ax.q, kind: "axis", axis: ax.k, label: `On ${AXIS_NAMES[ax.k]} Axis`, normal: plane?.normal ?? up };
    }
    // ...or parallel to an edge rested on earlier (#520)
    let par: { q: THREE.Vector3; d: number; e: [THREE.Vector3, THREE.Vector3] } | null = null;
    for (const e of recentEdges) {
      const dir = e[1].clone().sub(e[0]);
      if (dir.lengthSq() < 1e-12) continue;
      dir.normalize();
      if (onAnAxis(dir)) continue;
      const q = closestOnLine(ray, opts.anchor, dir);
      if (!onPlane(q) || q.distanceTo(opts.anchor) < 1e-4) continue;
      const sc = screen(env, q);
      if (sc.behind) continue;
      const d = Math.hypot(sc.x - mx, sc.y - my);
      if (d < 10 && (!par || d < par.d)) par = { q, d, e };
    }
    if (par) return { p: par.q, kind: "parallel", label: "Parallel to Edge", along: par.e[1].clone().sub(par.e[0]).normalize(), ref: [par.e[0].clone(), par.e[1].clone()], normal: plane?.normal ?? up };
  }

  // what's under the cursor: a point lined up with an earlier one mustn't leave it, or the line tool went up or down off
  // the ground (or off a face) with nothing there to see (#516). In the sky, anything goes.
  // (Drawing on from a point that is itself off that surface, lining up at its height is the point, so no rule then.)
  const ground = new THREE.Plane(up, -env.groundZ);
  let under = plane ? null : hit?.face ? new THREE.Plane().setFromNormalAndCoplanarPoint(V(hit.face.normal), hit.point) : hit ? null : ray.intersectPlane(ground, new THREE.Vector3()) ? ground : null;
  if (under && opts.anchor && Math.abs(under.distanceToPoint(opts.anchor)) > 1e-3) under = null;
  // only along an axis that leaves that surface (blue over the ground): level with a point at some height stays
  const offUnder = (k: Axis) => !!under && Math.abs(AXES[k].dot(under.normal)) > 0.9;

  // in line with two points hovered earlier at once: where their axis lines cross (the middle
  // of a board, from the midpoints of two of its sides). It is a point, so it catches the cursor
  // from as far as a midpoint or a guide point does, further than the single line below.
  {
    let x: { q: THREE.Vector3; d: number; a: THREE.Vector3; b: THREE.Vector3; ka: Axis; kb: Axis } | null = null;
    for (let i = 0; i < recent.length; i++) {
      for (let j = i + 1; j < recent.length; j++) {
        const a = recent[i], b = recent[j];
        for (const ka of [0, 1, 2] as Axis[]) {
          for (const kb of [0, 1, 2] as Axis[]) {
            if (ka === kb) continue;
            const q = crossing(a, AXES[ka], b, AXES[kb]);
            // (a crossing at one of the two points is that point: nothing new to line up with)
            if (!q || q.distanceTo(a) < 1e-6 || q.distanceTo(b) < 1e-6 || !onPlane(q) || offUnder(ka) || offUnder(kb) || !visible(q)) continue;
            const sc = screen(env, q);
            if (sc.behind) continue;
            const d = Math.hypot(sc.x - mx, sc.y - my);
            if (d < 10 && (!x || d < x.d)) x = { q, d, a, b, ka, kb };
          }
        }
      }
    }
    if (x) return { p: x.q, from: x.a.clone(), from2: x.b.clone(), kind: "axis", axis: x.ka, axis2: x.kb, label: "From Points", normal: plane?.normal ?? (hit?.face ? V(hit.face.normal) : up) };
  }

  // on an edge, a guide line or one of the drawing axes. Before "From Point": an
  // edge drawn along an axis lies on the axis lines through its own corners, so
  // From Point used to win over most of a rectangle's sides (#231)
  let line: { p: THREE.Vector3; d: number; along: THREE.Vector3; label: string; kind: Snap["kind"]; a: THREE.Vector3; b: THREE.Vector3 } | null = null;
  const onSeg = (a: THREE.Vector3, b: THREE.Vector3, label: string, kind: Snap["kind"], infinite: boolean) => {
    const dir = b.clone().sub(a);
    const len = dir.length();
    if (len < 1e-9) return;
    const q = closestOnLine(ray, a, dir.clone().normalize());
    if (!infinite) {
      const t = q.clone().sub(a).dot(dir) / (len * len);
      if (t < 0 || t > 1) return;
    }
    if (!onPlane(q) || !visible(q)) return;
    const sc = screen(env, q);
    if (sc.behind) return;
    const d = Math.hypot(sc.x - mx, sc.y - my);
    if (d < 7 && (!line || d < line.d)) line = { p: q, d, along: dir.normalize(), label, kind, a, b };
  };
  for (let i = 0; i < segs.length; i += 6) {
    onSeg(new THREE.Vector3(segs[i], segs[i + 1], segs[i + 2]), new THREE.Vector3(segs[i + 3], segs[i + 4], segs[i + 5]), "On Edge", "on-edge", false);
  }
  for (const g of s.guides) if (g.dir) onSeg(V(g.p), V(g.p).add(V(g.dir)), "On Guide", "on-guide", true);
  // the drawing axes themselves (as drawn: 300 m out from the origin), when no edge or guide is nearer
  if (!line) {
    const o = s.axes ? V(s.axes[0]) : new THREE.Vector3();
    for (const k of [0, 1, 2] as Axis[]) onSeg(o, o.clone().addScaledVector(AXES[k], 300), `On ${AXIS_NAMES[k]} Axis`, "on-edge", false);
  }
  if (line) {
    const l = line as { p: THREE.Vector3; along: THREE.Vector3; label: string; kind: Snap["kind"]; a?: THREE.Vector3; b?: THREE.Vector3 };
    if (l.kind === "on-edge" && l.a && l.b) rememberEdge(l.a, l.b);
    return { p: l.p, kind: l.kind, label: l.label, along: l.along, normal: planeN.clone(), face: hit?.face ?? undefined };
  }

  // past the end of an edge rested on earlier, along its line (#520); not off the surface under the cursor
  {
    let ext: { q: THREE.Vector3; d: number; e: [THREE.Vector3, THREE.Vector3]; end: THREE.Vector3 } | null = null;
    for (const e of recentEdges) {
      const dir = e[1].clone().sub(e[0]);
      const len = dir.length();
      if (len < 1e-9) continue;
      dir.divideScalar(len);
      if (under && Math.abs(dir.dot(under.normal)) > 0.9) continue;
      const q = closestOnLine(ray, e[0], dir);
      const t = q.clone().sub(e[0]).dot(dir);
      if (t >= -1e-6 && t <= len + 1e-6) continue;
      if (!onPlane(q) || !visible(q) || (under && Math.abs(under.distanceToPoint(q)) > 1e-3)) continue;
      const sc = screen(env, q);
      if (sc.behind) continue;
      const d = Math.hypot(sc.x - mx, sc.y - my);
      if (d < 7 && (!ext || d < ext.d)) ext = { q, d, e, end: t < 0 ? e[0] : e[1] };
    }
    if (ext) return { p: ext.q, from: ext.end.clone(), kind: "extension", label: "Edge Extension", along: ext.e[1].clone().sub(ext.e[0]).normalize(), ref: [ext.e[0].clone(), ext.e[1].clone()], normal: planeN.clone(), face: hit?.face ?? undefined };
  }

  // in line with a point hovered earlier, along an axis
  {
    let fp: { q: THREE.Vector3; d: number; k: Axis; r: THREE.Vector3 } | null = null;
    for (const r of recent) {
      for (const k of [0, 1, 2] as Axis[]) {
        const q = closestOnLine(ray, r, AXES[k]);
        if (q.distanceTo(r) < 0.05 || !onPlane(q) || offUnder(k) || !visible(q)) continue;
        const sc = screen(env, q);
        if (sc.behind) continue;
        const d = Math.hypot(sc.x - mx, sc.y - my);
        if (d < 7 && (!fp || d < fp.d)) fp = { q, d, k, r };
      }
    }
    if (fp) return { p: fp.q, from: fp.r.clone(), kind: "axis", axis: fp.k, label: "From Point", normal: plane?.normal ?? (hit?.face ? V(hit.face.normal) : up) };
  }

  // drawing plane, face, ground
  if (plane && !onSheet) {
    const q = ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(plane.normal, plane.origin), new THREE.Vector3());
    if (q) return { p: q, kind: "plane", label: "", normal: plane.normal.clone() };
  }
  if (hit && hit.face) return { p: hit.point.clone(), kind: "face", label: "On Face", face: hit.face, normal: V(hit.face.normal) };
  if (hit) return { p: hit.point.clone(), kind: "face", label: "On Face", normal: up };
  const g = ray.intersectPlane(new THREE.Plane(up, -env.groundZ), new THREE.Vector3());
  return { p: g ?? opts.anchor?.clone() ?? new THREE.Vector3(), kind: "ground", label: "On Ground", normal: up };
}

export const V = (a: ArrayLike<number>) => new THREE.Vector3(a[0], a[1], a[2]);
