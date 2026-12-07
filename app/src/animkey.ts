// The small maths of keying and of what the Channel Box fields mean (#412). The engine does every curve and pose
// (`anim_eval`, `anim_curve`); this works out only the *keys to set* from a move, turn or stretch somebody made, and
// the turns of a component's own transform. Pure, so the Vitest suite checks it.

import type { ChannelId } from "./anim";

export type V3 = [number, number, number];
/** a 3 x 3 matrix as rows */
export type M3 = [V3, V3, V3];

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

export const mul3 = (a: M3, b: M3): M3 => a.map((r) => [0, 1, 2].map((c) => r[0] * b[0][c] + r[1] * b[1][c] + r[2] * b[2][c])) as M3;
export const transpose3 = (m: M3): M3 => [0, 1, 2].map((c) => [m[0][c], m[1][c], m[2][c]]) as M3;
export const apply3 = (m: M3, v: V3): V3 => m.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]) as V3;

/** the turn of the engine's rotation channels: degrees about X, then Y, then Z (R = Rz * Ry * Rx) */
export function eulerToMat(r: V3): M3 {
  const [cx, sx] = [Math.cos(rad(r[0])), Math.sin(rad(r[0]))];
  const [cy, sy] = [Math.cos(rad(r[1])), Math.sin(rad(r[1]))];
  const [cz, sz] = [Math.cos(rad(r[2])), Math.sin(rad(r[2]))];
  const rx: M3 = [[1, 0, 0], [0, cx, -sx], [0, sx, cx]];
  const ry: M3 = [[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]];
  const rz: M3 = [[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]];
  return mul3(rz, mul3(ry, rx));
}

/** the degrees about X, Y, Z of a turn (the inverse of `eulerToMat`) */
export function matToEuler(m: M3): V3 {
  const sy = Math.max(-1, Math.min(1, -m[2][0]));
  const ry = Math.asin(sy);
  if (Math.abs(sy) > 0.999999) return [deg(Math.atan2(-m[1][2], m[1][1])), deg(ry), 0];
  return [deg(Math.atan2(m[2][1], m[2][2])), deg(ry), deg(Math.atan2(m[1][0], m[0][0]))];
}

/** a turn as an axis and an angle in degrees (what the Rotate command takes) */
export function matToAxisAngle(m: M3): { axis: V3; angle: number } {
  const c = Math.max(-1, Math.min(1, (m[0][0] + m[1][1] + m[2][2] - 1) / 2));
  const angle = Math.acos(c);
  if (angle < 1e-9) return { axis: [0, 0, 1], angle: 0 };
  let axis: V3;
  if (Math.PI - angle < 1e-6) {
    // half a turn: the axis is in the columns of (R + I) / 2
    const k = [0, 1, 2].map((i) => (m[i][i] + 1) / 2);
    const i = k.indexOf(Math.max(...k));
    const a = Math.sqrt(Math.max(0, k[i]));
    axis = [0, 0, 0];
    axis[i] = a;
    for (let j = 0; j < 3; j++) if (j !== i) axis[j] = (m[i][j] + m[j][i]) / (4 * a);
  } else {
    const s = 2 * Math.sin(angle);
    axis = [(m[2][1] - m[1][2]) / s, (m[0][2] - m[2][0]) / s, (m[1][0] - m[0][1]) / s];
  }
  const n = Math.hypot(...axis) || 1;
  return { axis: axis.map((x) => x / n) as V3, angle: deg(angle) };
}

export function axisAngleToMat(axis: V3, angleDeg: number): M3 {
  const n = Math.hypot(...axis) || 1;
  const [x, y, z] = axis.map((v) => v / n);
  const a = rad(angleDeg);
  const [c, s] = [Math.cos(a), Math.sin(a)];
  const t = 1 - c;
  return [
    [t * x * x + c, t * x * y - s * z, t * x * z + s * y],
    [t * x * y + s * z, t * y * y + c, t * y * z - s * x],
    [t * x * z - s * y, t * y * z + s * x, t * z * z + c],
  ];
}

/** A component's transform (16 numbers by columns) as its position, turn (degrees) and size along its own axes. */
export function splitTransform(t: number[]): { position: V3; rotation: V3; scale: V3 } {
  const col = (i: number): V3 => [t[i * 4], t[i * 4 + 1], t[i * 4 + 2]];
  const cols = [col(0), col(1), col(2)];
  const scale = cols.map((c) => Math.hypot(...c)) as V3;
  const m: M3 = [0, 1, 2].map((r) => [0, 1, 2].map((c) => (scale[c] > 1e-12 ? cols[c][r] / scale[c] : r === c ? 1 : 0))) as M3;
  return { position: [t[12], t[13], t[14]], rotation: matToEuler(m), scale };
}

/** The Rotate command that takes a component turned `from` (degrees, X Y Z) to turned `to`: about its own origin. */
export function turnBetween(from: V3, to: V3): { axis: V3; angle: number } {
  return matToAxisAngle(mul3(eulerToMat(to), transpose3(eulerToMat(from))));
}

export type PoseNow = { position: V3; rotation: V3; scale: V3; pivot: V3 };
/** the animation's channels as a Record, from a pose `anim_eval` gave */
export const poseValues = (p: { position: number[]; rotation: number[]; scale: number[]; visible: boolean }): Record<ChannelId, number> => ({
  px: p.position[0], py: p.position[1], pz: p.position[2],
  rx: p.rotation[0], ry: p.rotation[1], rz: p.rotation[2],
  sx: p.scale[0], sy: p.scale[1], sz: p.scale[2],
  vis: p.visible ? 1 : 0,
});

export type Edit = { cmd: "move"; by: V3 } | { cmd: "rotate"; center: V3; axis: V3; angle: number } | { cmd: "scale"; center: V3; factor: V3 };

/**
 * The channel values of an animated object after a move, turn or stretch made on top of its pose: the same object
 * moves, turns or stretches by the same amount on top of the animation (a key at the playhead holds the result).
 * `pose` is what `anim_eval` gave at the playhead: the animation's changes on the model, about `pose.pivot`.
 */
export function keyedAfter(pose: PoseNow, e: Edit): Partial<Record<ChannelId, number>> {
  const at = (p: V3): V3 => [p[0] + pose.pivot[0] + pose.position[0], p[1] + pose.pivot[1] + pose.position[1], p[2] + pose.pivot[2] + pose.position[2]];
  // where the pivot is now, and where the edit puts it
  const here = at([0, 0, 0]);
  let there: V3;
  let rotation = pose.rotation;
  let scale = pose.scale;
  if (e.cmd === "move") there = [here[0] + e.by[0], here[1] + e.by[1], here[2] + e.by[2]];
  else if (e.cmd === "rotate") {
    const r = axisAngleToMat(e.axis, e.angle);
    const rel = apply3(r, [here[0] - e.center[0], here[1] - e.center[1], here[2] - e.center[2]]);
    there = [e.center[0] + rel[0], e.center[1] + rel[1], e.center[2] + rel[2]];
    rotation = matToEuler(mul3(r, eulerToMat(pose.rotation)));
  } else {
    there = [0, 1, 2].map((i) => e.center[i] + (here[i] - e.center[i]) * e.factor[i]) as V3;
    scale = [0, 1, 2].map((i) => pose.scale[i] * e.factor[i]) as V3;
  }
  const position = [0, 1, 2].map((i) => there[i] - pose.pivot[i]) as V3;
  return { px: position[0], py: position[1], pz: position[2], rx: rotation[0], ry: rotation[1], rz: rotation[2], sx: scale[0], sy: scale[1], sz: scale[2] };
}

/** the tick spacing in frames: every frame while there is room, and the label step (a multiple of 12) */
export function frameTicks(span: number): { step: number; label: number } {
  let step = 1;
  while (span / step > 120) step *= 2;
  let label = 12;
  while (span / label > 14) label *= 2;
  return { step, label: Math.max(label, step) };
}
