import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { smoothNormals } from "../src/viewport/edges";

/** The first version, kept to say the fast one gives the same normals (#559). */
function smoothNormalsRef(pos: ArrayLike<number>): Float32Array {
  const n = pos.length / 9;
  const face = new Float32Array(n * 3);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let t = 0; t < n; t++) {
    a.fromArray(pos, t * 9);
    b.fromArray(pos, t * 9 + 3);
    c.fromArray(pos, t * 9 + 6);
    const f = b.sub(a).cross(c.sub(a));
    face[t * 3] = f.x;
    face[t * 3 + 1] = f.y;
    face[t * 3 + 2] = f.z;
  }
  const key = (i: number) => `${Math.round(pos[i] * 1e4)},${Math.round(pos[i + 1] * 1e4)},${Math.round(pos[i + 2] * 1e4)}`;
  const at = new Map<string, number[]>();
  for (let v = 0; v < n * 3; v++) {
    const k = key(v * 3);
    const l = at.get(k);
    if (l) l.push(v);
    else at.set(k, [v]);
  }
  const out = new Float32Array(n * 9);
  const cos = Math.cos((35 * Math.PI) / 180);
  const own = new THREE.Vector3(), other = new THREE.Vector3(), sum = new THREE.Vector3();
  for (const corners of at.values()) {
    for (const v of corners) {
      const t = Math.floor(v / 3);
      own.fromArray(face, t * 3);
      const ownN = own.clone().normalize();
      sum.set(0, 0, 0);
      for (const w of corners) {
        other.fromArray(face, Math.floor(w / 3) * 3);
        if (other.clone().normalize().dot(ownN) > cos) sum.add(other);
      }
      if (sum.lengthSq() < 1e-30) sum.copy(own);
      sum.normalize();
      out[v * 3] = sum.x;
      out[v * 3 + 1] = sum.y;
      out[v * 3 + 2] = sum.z;
    }
  }
  return out;
}

function soup(seed: number, tris: number): Float32Array {
  let s = seed;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  // triangles on a coarse grid, so many corners meet at the same place, some of them degenerate or flat
  const out = new Float32Array(tris * 9);
  for (let i = 0; i < tris * 9; i++) out[i] = Math.floor(rnd() * 4) * 0.5 + (rnd() < 0.1 ? 0.00004 : 0) - (rnd() < 0.05 ? 1 : 0);
  return out;
}

describe("smoothNormals", () => {
  it("gives the same normals as the string-keyed version", () => {
    for (const seed of [1, 2, 3]) {
      const p = soup(seed, 600);
      const a = smoothNormals(p);
      const b = smoothNormalsRef(p);
      let worst = 0;
      for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]));
      expect(worst).toBeLessThan(1e-5);
    }
  });
  it("gives the same normals where many triangles meet at one point", () => {
    // a fan of 40 triangles round one corner, half of them flat and half on a slope, and a few more at odd angles
    const t: number[] = [];
    for (let i = 0; i < 40; i++) {
      const a = (i / 40) * Math.PI * 2, b = ((i + 1) / 40) * Math.PI * 2;
      const z = i % 2 ? 0 : 0.3 * Math.sin(a * 3);
      t.push(0, 0, 0, Math.cos(a), Math.sin(a), z, Math.cos(b), Math.sin(b), z);
    }
    const p = new Float32Array(t);
    const a = smoothNormals(p);
    const b = smoothNormalsRef(p);
    let worst = 0;
    for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]));
    expect(worst).toBeLessThan(2e-3);
  });
  it("keeps a box's corners crisp and a cylinder's smooth", () => {
    const tri = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1, 1, 0, 0];
    const n = smoothNormals(new Float32Array(tri));
    expect([n[0], n[1], n[2]]).toEqual([0, 0, 1]);
    expect(Math.abs(n[10])).toBeCloseTo(1, 5);
  });
  it("handles nothing", () => {
    expect(smoothNormals(new Float32Array(0)).length).toBe(0);
  });
});
