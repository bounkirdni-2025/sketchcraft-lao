// Play mode (#413): the game pieces a model carries, found by name. The Play mode plugin (core/plugins/play-mode) makes
// them with ordinary groups; nothing here edits anything.
//
//   "Spawn point"            where Play starts you. "Spawn point 90" faces 90 degrees from red toward green.
//   "Trigger: Welcome home"  a volume: walking into its box shows the message. It is never solid.
//
// A group nested inside a marker belongs to it, so a marker can be built from several parts.
import type { Scene } from "../engine";

export type Vec3 = [number, number, number];

export interface Spawn {
  /** the middle of the marker, at its lowest */
  at: Vec3;
  /** turned from red toward green (radians) */
  yaw: number;
  group: number;
}
export interface Trigger {
  group: number;
  message: string;
  min: Vec3;
  max: Vec3;
}
export interface Markers {
  spawn: Spawn | null;
  triggers: Trigger[];
  /** every group that is a marker or inside one: its triangles are not solid */
  ids: Set<number>;
}

const SPAWN = /^\s*spawn\s*point\b[^\d-]*(-?\d+(?:\.\d+)?)?/i;
const TRIGGER = /^\s*trigger\s*:\s*(.*)$/i;

/** the name a spawn point gets, from the way it faces (degrees) */
export const spawnName = (degrees: number) => `Spawn point ${Math.round(degrees)}`;
/** the name a trigger gets, from its message */
export const triggerName = (message: string) => `Trigger: ${message.trim().replace(/\s+/g, " ").slice(0, 200)}`;

export function findMarkers(scene: Pick<Scene, "groups" | "faces"> | null | undefined): Markers {
  const out: Markers = { spawn: null, triggers: [], ids: new Set() };
  const groups = scene?.groups ?? [];
  if (!groups.length) return out;
  const byId = new Map(groups.map((g) => [g.id, g]));
  // the marker a group is inside of (or is), by walking up
  const markerOf = new Map<number, number>();
  const kind = (name: string) => (SPAWN.test(name) ? "spawn" : TRIGGER.test(name) ? "trigger" : null);
  for (const g of groups) {
    let at: number | null = g.id;
    for (let n = 0; at != null && n < 64; n++) {
      const x = byId.get(at);
      if (!x) break;
      if (kind(x.name)) {
        markerOf.set(g.id, x.id);
        break;
      }
      at = x.parent;
    }
  }
  if (!markerOf.size) return out;
  const box = new Map<number, { min: Vec3; max: Vec3 }>();
  for (const f of scene?.faces ?? []) {
    const m = f.group != null ? markerOf.get(f.group) : undefined;
    if (m == null) continue;
    let b = box.get(m);
    if (!b) box.set(m, (b = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }));
    for (const p of f.outer)
      for (let k = 0; k < 3; k++) {
        if (p[k] < b.min[k]) b.min[k] = p[k];
        if (p[k] > b.max[k]) b.max[k] = p[k];
      }
  }
  for (const id of markerOf.keys()) out.ids.add(id);
  for (const g of groups) {
    if (markerOf.get(g.id) !== g.id) continue;
    const b = box.get(g.id);
    if (!b || !isFinite(b.min[0])) continue;
    const s = SPAWN.exec(g.name);
    if (s) {
      if (!out.spawn)
        out.spawn = {
          at: [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, b.min[2]],
          yaw: (Number(s[1] ?? 0) * Math.PI) / 180,
          group: g.id,
        };
      continue;
    }
    const t = TRIGGER.exec(g.name);
    if (t) out.triggers.push({ group: g.id, message: (t[1].trim() || g.name).slice(0, 200), min: b.min, max: b.max });
  }
  return out;
}

/** the triggers a body with its feet at (x, y, z) and a head `height` higher is inside */
export function triggersAt(list: Trigger[], x: number, y: number, z: number, height = 1.8): Trigger[] {
  return list.filter((t) => x >= t.min[0] && x <= t.max[0] && y >= t.min[1] && y <= t.max[1] && z + height >= t.min[2] && z <= t.max[2]);
}
