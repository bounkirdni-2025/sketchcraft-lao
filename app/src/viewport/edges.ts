import * as THREE from "three";

/** Little deterministic noise for sketchy lines. */
function jitter(i: number): number {
  const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x) - 0.5;
}

/** Edge segments, lengthened past their ends and/or doubled and wobbled. */
export function styledEdges(seg: ArrayLike<number>, size: number, extend: boolean, sketchy: boolean): number[] {
  const out: number[] = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3(), side = new THREE.Vector3();
  const ext = extend ? size * 0.012 : 0;
  for (let i = 0; i < seg.length; i += 6) {
    a.fromArray(seg, i);
    b.fromArray(seg, i + 3);
    d.subVectors(b, a);
    const len = d.length();
    if (len < 1e-9) continue;
    d.divideScalar(len);
    const copies = sketchy ? 2 : 1;
    // run-ons and wobble scale with the edge itself, so small things stay tidy
    const cap = Math.min(ext, len * 0.18);
    const wob = Math.min(size * 0.003, len * 0.02);
    for (let c = 0; c < copies; c++) {
      const k = i / 6 + c * 7919;
      const e0 = cap + (sketchy ? Math.abs(jitter(k)) * Math.min(size * 0.01, len * 0.12) : 0);
      const e1 = cap + (sketchy ? Math.abs(jitter(k + 1)) * Math.min(size * 0.01, len * 0.12) : 0);
      const p = a.clone().addScaledVector(d, -e0);
      const q = b.clone().addScaledVector(d, e1);
      if (sketchy) {
        // a small sideways wobble, different at each end
        side.set(-d.y, d.x, d.z * 0.3).normalize();
        if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
        p.addScaledVector(side, jitter(k + 2) * wob);
        q.addScaledVector(side, jitter(k + 3) * wob);
      }
      out.push(p.x, p.y, p.z, q.x, q.y, q.z);
    }
  }
  return out;
}

/**
 * Corners of a triangle soup that are at the same place (to 0.1 mm), as chains: `head[slot]` is the last corner at a place
 * (or -1), `next[corner]` the one before it there. A hash table of numbers in typed arrays: the string-keyed Map this replaces
 * was over a second of every rebuild of a model of 600,000 triangles (#559).
 */
function groupCorners(pos: ArrayLike<number>): { head: Int32Array; next: Int32Array; size: number } {
  const nv = Math.floor(pos.length / 3);
  const kx = new Float64Array(nv), ky = new Float64Array(nv), kz = new Float64Array(nv);
  let size = 1024;
  while (size < nv * 2) size *= 2;
  const mask = size - 1;
  const head = new Int32Array(size).fill(-1);
  const next = new Int32Array(nv).fill(-1);
  for (let v = 0; v < nv; v++) {
    // (+ 0 turns a -0 into 0, as the text of the old key did)
    const x = Math.round(pos[v * 3] * 1e4) + 0, y = Math.round(pos[v * 3 + 1] * 1e4) + 0, z = Math.round(pos[v * 3 + 2] * 1e4) + 0;
    kx[v] = x;
    ky[v] = y;
    kz[v] = z;
    let h = (Math.imul(x | 0, 73856093) ^ Math.imul(y | 0, 19349663) ^ Math.imul(z | 0, 83492791)) & mask;
    for (;;) {
      const r = head[h];
      if (r < 0) {
        head[h] = v;
        break;
      }
      if (kx[r] === x && ky[r] === y && kz[r] === z) {
        next[v] = r;
        head[h] = v;
        break;
      }
      h = (h + 1) & mask;
    }
  }
  return { head, next, size };
}

/** Normals averaged at every shared corner (for the profile outline). */
export function averagedNormals(pos: ArrayLike<number>): Float32Array {
  const n = Math.floor(pos.length / 9);
  const un = new Float32Array(n * 3);
  for (let t = 0; t < n; t++) {
    const o = t * 9;
    const bx = pos[o + 3] - pos[o], by = pos[o + 4] - pos[o + 1], bz = pos[o + 5] - pos[o + 2];
    const cx = pos[o + 6] - pos[o], cy = pos[o + 7] - pos[o + 1], cz = pos[o + 8] - pos[o + 2];
    const fx = by * cz - bz * cy, fy = bz * cx - bx * cz, fz = bx * cy - by * cx;
    const l = Math.hypot(fx, fy, fz);
    if (l > 0) {
      un[t * 3] = fx / l;
      un[t * 3 + 1] = fy / l;
      un[t * 3 + 2] = fz / l;
    }
  }
  const { head, next, size } = groupCorners(pos);
  const out = new Float32Array(pos.length);
  for (let h = 0; h < size; h++) {
    if (head[h] < 0) continue;
    let sx = 0, sy = 0, sz = 0;
    for (let v = head[h]; v >= 0; v = next[v]) {
      const u = Math.floor(v / 3) * 3;
      sx += un[u];
      sy += un[u + 1];
      sz += un[u + 2];
    }
    const l = Math.hypot(sx, sy, sz) || 1;
    for (let v = head[h]; v >= 0; v = next[v]) {
      out[v * 3] = sx / l;
      out[v * 3 + 1] = sy / l;
      out[v * 3 + 2] = sz / l;
    }
  }
  return out;
}

/**
 * Per-corner normals for a triangle soup: corners where neighboring
 * triangles meet at under 35 degrees share an averaged normal (smooth
 * ground, cylinders), sharper corners keep the triangle's own (crisp boxes).
 */
export function smoothNormals(pos: ArrayLike<number>): Float32Array {
  // (typed arrays and a hash table of numbers, not strings and a Map: the same normals as the string-keyed version, see the test)
  const n = Math.floor(pos.length / 9);
  const face = new Float32Array(n * 3);
  const unit = new Float32Array(n * 3);
  for (let t = 0; t < n; t++) {
    const o = t * 9;
    const bx = pos[o + 3] - pos[o], by = pos[o + 4] - pos[o + 1], bz = pos[o + 5] - pos[o + 2];
    const cx = pos[o + 6] - pos[o], cy = pos[o + 7] - pos[o + 1], cz = pos[o + 8] - pos[o + 2];
    // not normalized: bigger triangles count more in the average
    const fx = by * cz - bz * cy, fy = bz * cx - bx * cz, fz = bx * cy - by * cx;
    face[t * 3] = fx;
    face[t * 3 + 1] = fy;
    face[t * 3 + 2] = fz;
    const l = Math.hypot(fx, fy, fz);
    if (l > 0) {
      unit[t * 3] = fx / l;
      unit[t * 3 + 1] = fy / l;
      unit[t * 3 + 2] = fz / l;
    }
  }
  const { head, next, size } = groupCorners(pos);
  const out = new Float32Array(n * 9);
  const cos = Math.cos((35 * Math.PI) / 180);
  // a place where many triangles meet (the middle of a fan, a corner of a big floor cut into triangles) mostly has the same few
  // directions over and over: those are added up once, not once for every pair of triangles
  const MAX_KINDS = 48;
  const kx = new Float32Array(MAX_KINDS), ky = new Float32Array(MAX_KINDS), kz = new Float32Array(MAX_KINDS);
  const fx = new Float64Array(MAX_KINDS), fy = new Float64Array(MAX_KINDS), fz = new Float64Array(MAX_KINDS);
  const rx = new Float64Array(MAX_KINDS), ry = new Float64Array(MAX_KINDS), rz = new Float64Array(MAX_KINDS);
  for (let h = 0; h < size; h++) {
    if (head[h] < 0) continue;
    let count = 0;
    for (let v = head[h]; v >= 0 && count < 9; v = next[v]) count++;
    if (count > 8) {
      let kinds = 0;
      let over = false;
      const kindOf = (t: number) => {
        const ux = unit[t * 3], uy = unit[t * 3 + 1], uz = unit[t * 3 + 2];
        for (let k = 0; k < kinds; k++) if (Math.abs(kx[k] - ux) < 1e-4 && Math.abs(ky[k] - uy) < 1e-4 && Math.abs(kz[k] - uz) < 1e-4) return k;
        if (kinds === MAX_KINDS) return -1;
        kx[kinds] = ux;
        ky[kinds] = uy;
        kz[kinds] = uz;
        fx[kinds] = fy[kinds] = fz[kinds] = 0;
        return kinds++;
      };
      for (let v = head[h]; v >= 0; v = next[v]) {
        const t = Math.floor(v / 3);
        const k = kindOf(t);
        if (k < 0) {
          over = true;
          break;
        }
        fx[k] += face[t * 3];
        fy[k] += face[t * 3 + 1];
        fz[k] += face[t * 3 + 2];
      }
      if (!over) {
        for (let k = 0; k < kinds; k++) {
          let sx = 0, sy = 0, sz = 0;
          for (let j = 0; j < kinds; j++) {
            if (kx[j] * kx[k] + ky[j] * ky[k] + kz[j] * kz[k] > cos) {
              sx += fx[j];
              sy += fy[j];
              sz += fz[j];
            }
          }
          if (sx * sx + sy * sy + sz * sz < 1e-30) {
            sx = kx[k];
            sy = ky[k];
            sz = kz[k];
          }
          const l = Math.hypot(sx, sy, sz) || 1;
          rx[k] = sx / l;
          ry[k] = sy / l;
          rz[k] = sz / l;
        }
        for (let v = head[h]; v >= 0; v = next[v]) {
          const k = kindOf(Math.floor(v / 3));
          out[v * 3] = rx[k];
          out[v * 3 + 1] = ry[k];
          out[v * 3 + 2] = rz[k];
        }
        continue;
      }
    }
    for (let v = head[h]; v >= 0; v = next[v]) {
      const t = Math.floor(v / 3);
      const ox = unit[t * 3], oy = unit[t * 3 + 1], oz = unit[t * 3 + 2];
      let sx = 0, sy = 0, sz = 0;
      for (let w = head[h]; w >= 0; w = next[w]) {
        const u = Math.floor(w / 3) * 3;
        if (unit[u] * ox + unit[u + 1] * oy + unit[u + 2] * oz > cos) {
          sx += face[u];
          sy += face[u + 1];
          sz += face[u + 2];
        }
      }
      if (sx * sx + sy * sy + sz * sz < 1e-30) {
        sx = face[t * 3];
        sy = face[t * 3 + 1];
        sz = face[t * 3 + 2];
      }
      const l = Math.hypot(sx, sy, sz) || 1;
      out[v * 3] = sx / l;
      out[v * 3 + 1] = sy / l;
      out[v * 3 + 2] = sz / l;
    }
  }
  return out;
}

/** A colour per triangle (3 numbers) as one per corner (9): no array made for each corner, which was most of a rebuild's colour time on a big model (#559). */
export function cornerColors(c: ArrayLike<number>): Float32Array {
  const n = Math.floor(c.length / 3);
  const out = new Float32Array(n * 9);
  for (let t = 0; t < n; t++) {
    const r = c[t * 3], g = c[t * 3 + 1], b = c[t * 3 + 2], o = t * 9;
    out[o] = out[o + 3] = out[o + 6] = r;
    out[o + 1] = out[o + 4] = out[o + 7] = g;
    out[o + 2] = out[o + 5] = out[o + 8] = b;
  }
  return out;
}
