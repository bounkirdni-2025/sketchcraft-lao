// The corner Move takes when nothing is selected (docs/guide/03-shaping.md, "Move a single corner").
import type { EdgeInfo, Vec3 } from "../engine";

/** How far (in metres) the snapped point may be from a corner for it to count: the drawn lines the snap reads are
 * single precision, a few micrometres off a corner drawn freehand (#596); a millimetre is still far closer than two
 * corners can be told apart on screen */
export const CORNER_MATCH_M = 1e-3;

const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/**
 * The corner nearest `p` among the lines of the open group (`open`: null for loose geometry), within CORNER_MATCH_M:
 * its id, its exact position, and the far ends of its lines (they stretch as it moves). Null when there is none. An
 * exact match missed every corner drawn freehand, and Move then took the whole edge instead (#596).
 */
export function cornerNear(edges: readonly EdgeInfo[], open: number | null, p: Vec3): { id: number; at: Vec3; far: Vec3[] } | null {
  const mine = edges.filter((e) => (e.group ?? null) === open && e.va != null && e.vb != null);
  let best = CORNER_MATCH_M;
  let hit: { id: number; at: Vec3 } | null = null;
  for (const e of mine) {
    for (const [id, q] of [[e.va!, e.a], [e.vb!, e.b]] as const) {
      const d = dist(q, p);
      if (d < best) [best, hit] = [d, { id, at: q }];
    }
  }
  if (!hit) return null;
  const far = mine.flatMap((e) => (e.va === hit!.id ? [e.b] : e.vb === hit!.id ? [e.a] : []));
  return { ...hit, far };
}
