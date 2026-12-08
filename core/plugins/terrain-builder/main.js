// Terrain builder: a landscape in one command, for game levels, concept-art backgrounds and site models. Pick a shape
// (rolling hills, mountains, a canyon, an island, dunes, a plateau) or a heightmap picture, a size, a height and a seed,
// and it builds a smooth triangulated surface or a terrain of blocks, painted by height and slope (sand, grass, rock,
// snow), with water if you like. The same seed gives the same terrain. It's grouped, and the run is one Undo step.
//
// "Terrain builder: backdrop ring" builds a ring of distant mountains round the model, for renders and concept art.
// "Terrain builder: sample valley" builds a valley with a lake, to try it on.
//
// All of it runs on this computer: no account, no network.

/** cells a side for each detail (the one-minute run limit holds even at High) */
const DETAIL = { Low: 64, Medium: 128, High: 192 };
const SHAPES = ["Rolling hills", "Mountains", "Canyon", "Island", "Dunes", "Plateau", "From a heightmap picture"];
const STYLES = ["Smooth", "Blocks"];
/** the materials, darkest band first; colours as sRGB 0-1 */
const BANDS = {
  sand: ["Terrain sand", [0.84, 0.76, 0.54]],
  grass: ["Terrain grass", [0.39, 0.56, 0.26]],
  rock: ["Terrain rock", [0.5, 0.48, 0.46]],
  snow: ["Terrain snow", [0.94, 0.95, 0.97]],
};
const WATER = ["Terrain water", [0.2, 0.45, 0.7]];
/** polygons a call: starts here, halves when a call is slow and grows back when calls are quick, so every call stays
 * well inside a plugin command's 10 s limit (big triangles, like the backdrop's, are slow to add) */
const BATCH = { start: 250, min: 50, max: 3000, slowMs: 3000, quickMs: 800 };
const MAX_HEIGHTMAP_SIDE = 257; // the heightmap is read at most this many samples a side

// ---- noise -----------------------------------------------------------------------------------------------------------
function hash(i, j, s) {
  let h = (i * 374761393 + j * 668265263 + s * 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const smooth = (t) => t * t * (3 - 2 * t);
function value(x, y, s) {
  const i = Math.floor(x), j = Math.floor(y), fx = smooth(x - i), fy = smooth(y - j);
  const a = hash(i, j, s), b = hash(i + 1, j, s), c = hash(i, j + 1, s), d = hash(i + 1, j + 1, s);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}
/** fractal noise 0..1 at (x, y) in 0..1 across the terrain; `octaves` layers each twice as fine */
function fbm(x, y, seed, base = 3, octaves = 5) {
  let sum = 0, amp = 0.5, norm = 0, f = base;
  for (let o = 0; o < octaves; o++) {
    sum += amp * value(x * f, y * f, seed + o * 101);
    norm += amp;
    amp *= 0.5;
    f *= 2;
  }
  return sum / norm;
}
const clamp01 = (v) => Math.max(0, Math.min(1, v));

/** height 0..1 of a shape at (u, v), each 0..1 across the terrain */
function shapeHeight(shape, u, v, seed) {
  switch (shape) {
    case "Mountains": {
      // ridged: sharp crests where the noise folds
      let sum = 0, amp = 0.55, f = 2.2, norm = 0;
      for (let o = 0; o < 5; o++) {
        const n = 1 - Math.abs(2 * value(u * f, v * f, seed + o * 37) - 1);
        sum += amp * n * n;
        norm += amp;
        amp *= 0.5;
        f *= 2.1;
      }
      return clamp01(Math.pow(sum / norm, 1.4) * 1.15);
    }
    case "Canyon": {
      // a high plain cut by a winding river gorge with stepped walls
      const plain = 0.82 + 0.18 * fbm(u, v, seed, 4, 4);
      const centre = 0.5 + 0.18 * Math.sin(u * 7 + seed) + 0.1 * (fbm(u, 0.3, seed + 7, 2, 3) - 0.5);
      const d = Math.abs(v - centre);
      const floor = 0.08 + 0.04 * fbm(u, v, seed + 3, 8, 2);
      const t = clamp01((d - 0.05) / 0.12);
      const stepped = Math.round(t * 4) / 4 * 0.6 + t * 0.4;
      return floor + (plain - floor) * smooth(stepped);
    }
    case "Island": {
      const r = Math.hypot(u - 0.5, v - 0.5) / 0.5;
      const edge = r + 0.25 * (fbm(u, v, seed + 9, 3, 3) - 0.5);
      const fall = clamp01(1 - edge * edge);
      return clamp01(fall * (0.25 + 0.85 * fbm(u, v, seed, 3, 5)));
    }
    case "Dunes": {
      const warp = 2.5 * fbm(u, v, seed, 2, 3);
      const x = (u * 9 + v * 3 + warp) % 1;
      const ridge = x < 0.7 ? x / 0.7 : (1 - x) / 0.3; // a long windward slope and a steep lee
      return clamp01(0.15 + 0.55 * smooth(ridge) * (0.6 + 0.4 * fbm(u, v, seed + 5, 2, 2)) + 0.15 * fbm(u, v, seed + 2, 6, 3));
    }
    case "Plateau": {
      // mesas: noise cut into terraces with soft steps
      const n = fbm(u, v, seed, 2.5, 5);
      const steps = 5, s = n * steps, k = Math.floor(s), f = s - k;
      return clamp01((k + smooth(clamp01((f - 0.75) / 0.25))) / steps);
    }
    default: // Rolling hills
      return clamp01(0.15 + 0.85 * fbm(u, v, seed, 2.5, 5));
  }
}

/**
 * The plan, without the plugin API (the tests call it): heights on an (n + 1) x (n + 1) grid and, for each band, the
 * polygons to draw (triangles for Smooth, block faces for Blocks); plus the water, when asked. Metres, Z up, centred on
 * `at`. `heightmap` is `{ width, height, heights }` (0..1, rows from the top) for "From a heightmap picture".
 */
function planTerrain(o) {
  const n = o.cells;
  const size = o.size, H = o.height, at = o.at || [0, 0, 0];
  const step = size / n;
  const x0 = at[0] - size / 2, y0 = at[1] - size / 2;
  const hs = new Float64Array((n + 1) * (n + 1));
  const sample = (u, v) => {
    if (o.shape !== "From a heightmap picture") return shapeHeight(o.shape, u, v, o.seed);
    const m = o.heightmap;
    if (!m) return 0;
    // bilinear, the picture's top row is the far (+y) edge
    const fx = u * (m.width - 1), fy = (1 - v) * (m.height - 1);
    const i = Math.min(m.width - 2, Math.floor(fx)), j = Math.min(m.height - 2, Math.floor(fy));
    const a = fx - i, b = fy - j, at_ = (ii, jj) => m.heights[jj * m.width + ii];
    return (1 - a) * (1 - b) * at_(i, j) + a * (1 - b) * at_(i + 1, j) + (1 - a) * b * at_(i, j + 1) + a * b * at_(i + 1, j + 1);
  };
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) hs[j * (n + 1) + i] = sample(i / n, j / n) * H;
  const h = (i, j) => hs[j * (n + 1) + i];
  const P = (i, j) => [x0 + i * step, y0 + j * step, at[2] + h(i, j)];
  const waterZ = o.water ? o.waterLevel * H : -Infinity;

  /** which band a spot falls in, by height (0..1 of the height) and slope (rise over run) */
  const band = (z, slope) => {
    const t = H > 0 ? z / H : 0;
    if (o.water && z < waterZ + Math.max(0.3, H * 0.02)) return "sand";
    if (!o.water && o.shape === "Dunes") return slope > 1.2 ? "rock" : "sand";
    if (t > 0.8 && slope < 1.4) return "snow";
    if (slope > 0.9 || t > 0.72) return "rock";
    return "grass";
  };
  const out = { sand: [], grass: [], rock: [], snow: [] };
  let faces = 0;

  if (o.style === "Blocks") {
    // columns of blocks a cell wide, as tall as the ground at the cell's middle, rounded to whole cells
    const top = new Int32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) top[j * n + i] = Math.max(1, Math.round((h(i, j) + h(i + 1, j) + h(i, j + 1) + h(i + 1, j + 1)) / 4 / step));
    const T = (i, j) => (i < 0 || j < 0 || i >= n || j >= n ? 0 : top[j * n + i]);
    // each column's blocks go in its band by the column's top; the sides below the top go in the same band
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const k = T(i, j), z = k * step;
      const slope = (Math.max(Math.abs(T(i + 1, j) - T(i - 1, j)), Math.abs(T(i, j + 1) - T(i, j - 1))) * step) / (2 * step);
      const list = out[band(z, slope)];
      const X = x0 + i * step, Y = y0 + j * step, Z = at[2];
      list.push([[X, Y, Z + z], [X + step, Y, Z + z], [X + step, Y + step, Z + z], [X, Y + step, Z + z]]);
      faces++;
      // a side wherever the neighbour is lower: one face from its top to ours
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nk = T(i + di, j + dj);
        if (nk >= k) continue;
        const za = Z + nk * step, zb = Z + z;
        const q =
          di === 1 ? [[X + step, Y, za], [X + step, Y + step, za], [X + step, Y + step, zb], [X + step, Y, zb]]
          : di === -1 ? [[X, Y + step, za], [X, Y, za], [X, Y, zb], [X, Y + step, zb]]
          : dj === 1 ? [[X + step, Y + step, za], [X, Y + step, za], [X, Y + step, zb], [X + step, Y + step, zb]]
          : [[X, Y, za], [X + step, Y, za], [X + step, Y, zb], [X, Y, zb]];
        list.push(q);
        faces++;
      }
    }
  } else {
    // two triangles a cell, the diagonal alternating so the slopes don't all lean one way
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const a = P(i, j), b = P(i + 1, j), c = P(i + 1, j + 1), d = P(i, j + 1);
      const tris = (i + j) % 2 ? [[a, b, c], [a, c, d]] : [[a, b, d], [b, c, d]];
      for (const t of tris) {
        const z = (t[0][2] + t[1][2] + t[2][2]) / 3 - at[2];
        // the slope of the triangle: its normal's tilt
        const ux = t[1][0] - t[0][0], uy = t[1][1] - t[0][1], uz = t[1][2] - t[0][2];
        const vx = t[2][0] - t[0][0], vy = t[2][1] - t[0][1], vz = t[2][2] - t[0][2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const slope = Math.hypot(nx, ny) / Math.max(1e-9, Math.abs(nz));
        out[band(z, slope)].push(t);
        faces++;
      }
    }
  }
  const water = o.water
    ? [[[x0, y0, at[2] + waterZ], [x0 + size, y0, at[2] + waterZ], [x0 + size, y0 + size, at[2] + waterZ], [x0, y0 + size, at[2] + waterZ]]]
    : null;
  return { bands: out, water, faces, heights: hs, step };
}

/** a ring of mountains from radius r0 out to r1 round `at`, rising outward; triangles by band */
function planBackdrop(o) {
  const { at, r0, r1, height, seed } = o;
  const around = 160, out_ = 14;
  const pts = [];
  for (let k = 0; k <= out_; k++) {
    const row = [];
    const t = k / out_;
    for (let a = 0; a < around; a++) {
      const ang = (2 * Math.PI * a) / around;
      const r = r0 + (r1 - r0) * t;
      // peaks round the ring: ridged noise along the angle, highest in the middle of the band, low at the inner edge
      const u = a / around, n = 1 - Math.abs(2 * value(u * 24, t * 3, seed) - 1), n2 = value(u * 70, t * 6, seed + 1);
      const profile = Math.sin(Math.PI * Math.min(1, t * 1.6)) * (t < 0.62 ? 1 : 1 - (t - 0.62) * 0.9);
      const z = height * profile * (0.45 + 0.45 * n * n + 0.1 * n2);
      row.push([at[0] + r * Math.cos(ang), at[1] + r * Math.sin(ang), at[2] + Math.max(0, z)]);
    }
    pts.push(row);
  }
  const out = { sand: [], grass: [], rock: [], snow: [] };
  for (let k = 0; k < out_; k++) for (let a = 0; a < around; a++) {
    const b = (a + 1) % around;
    for (const t of [[pts[k][a], pts[k + 1][a], pts[k + 1][b]], [pts[k][a], pts[k + 1][b], pts[k][b]]]) {
      const z = (t[0][2] + t[1][2] + t[2][2]) / 3 - at[2];
      const tz = z / height;
      // out, then round counter-clockwise: wound so its front faces up, like any ground
      out[tz > 0.78 ? "snow" : tz > 0.32 ? "rock" : "grass"].push(t);
    }
  }
  return out;
}

/** draw a plan: a group "name" with a group per band, each painted; then water; returns the group's id. Groups opened
 * here are always closed again, even when a command fails, so a failed run never leaves the person inside a group. */
async function draw(ctx, name, bands, water, soft) {
  let open = 0;
  const run = async (cmd) => {
    const r = await ctx.run(cmd);
    if (!r || r.ok === false) throw new Error((r && r.error) || cmd.cmd);
    if (cmd.cmd === "begin_group") open++;
    if (cmd.cmd === "end_group") open--;
    return r;
  };
  try {
    const top = await run({ cmd: "begin_group", name });
    const parts = Object.entries(bands).filter(([, list]) => list.length);
    let done = 0, batch = BATCH.start;
    const total = parts.reduce((s, [, l]) => s + l.length, 0) || 1;
    for (const [key, list] of parts) {
      const [mat, color] = BANDS[key];
      const g = await run({ cmd: "begin_group", name: mat.replace("Terrain ", "") });
      for (let i = 0; i < list.length; ) {
        const items = list.slice(i, i + batch);
        const t0 = Date.now();
        const r = await run({ cmd: "polygons", items, exact: true });
        const ms = Date.now() - t0;
        batch = ms > BATCH.slowMs ? Math.max(BATCH.min, batch >> 1) : ms < BATCH.quickMs ? Math.min(BATCH.max, batch * 2) : batch;
        // smooth ground: the triangles' seams are not edges anyone drew (softened a batch at a time: one call for a
        // whole band can outlast a command's time limit)
        if (soft && r.faces && r.faces.length) await run({ cmd: "soften", ids: r.faces });
        i += items.length;
        done += items.length;
        ctx.progress && ctx.progress("Building the terrain…", done / total);
      }
      await run({ cmd: "end_group" });
      await run({ cmd: "material", name: mat, color, roughness: 1, metalness: 0 });
      await run({ cmd: "paint", ids: [g.group], material: mat });
    }
    if (water) {
      const w = await run({ cmd: "begin_group", name: "Water" });
      await run({ cmd: "polygons", items: water, exact: true });
      await run({ cmd: "end_group" });
      await run({ cmd: "material", name: WATER[0], color: WATER[1], roughness: 0.35, metalness: 0 });
      await run({ cmd: "paint", ids: [w.group], material: WATER[0] });
    }
    await run({ cmd: "end_group" });
    return top.group;
  } finally {
    while (open-- > 0) await ctx.run({ cmd: "end_group" });
  }
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
/** Bytes (a Uint8Array) as base64: the plugin worker has no Buffer, and btoa on a big string is slow (as Trace a GIF) */
function toBase64(bytes) {
  const parts = [];
  const n = bytes.length;
  for (let i = 0; i < n; i += 3) {
    const a = bytes[i], b = i + 1 < n ? bytes[i + 1] : 0, c = i + 2 < n ? bytes[i + 2] : 0;
    parts.push(B64[a >> 2] + B64[((a & 3) << 4) | (b >> 4)] + (i + 1 < n ? B64[((b & 15) << 2) | (c >> 6)] : "=") + (i + 2 < n ? B64[c & 63] : "="));
  }
  return parts.join("");
}

/** a picked heightmap picture, read by the engine into at most MAX_HEIGHTMAP_SIDE samples a side */
async function readHeightmap(ctx, file) {
  const r = await ctx.run({ cmd: "image_heights", data: toBase64(file.bytes), size: MAX_HEIGHTMAP_SIDE });
  if (!r || r.ok === false) throw new Error((r && r.error) || "couldn't read that picture");
  return r;
}

sketchcraft.command("terrain", async (ctx) => {
  const a = await ctx.ask({
    title: "Terrain builder",
    text: "A landscape from a shape or a heightmap picture: smooth or in blocks, painted by height and slope.",
    ok: "Build",
    fields: [
      { id: "shape", label: "Shape", type: "choice", options: SHAPES, section: "Shape" },
      { id: "seed", label: "Seed", type: "number", value: 1, hint: "The same seed gives the same terrain; change it for another." },
      { id: "size", label: "Size", type: "length", value: 100, min: 2, max: 5000, section: "Size" },
      { id: "height", label: "Height", type: "length", value: 20, min: 0.1, max: 2000 },
      { id: "detail", label: "Detail", type: "choice", options: Object.keys(DETAIL), value: "Medium" },
      { id: "style", label: "Style", type: "choice", options: STYLES, section: "Look" },
      { id: "water", label: "Water", type: "check", value: false },
      { id: "level", label: "Water level (% of the height)", type: "number", value: 25, min: 0, max: 100 },
    ],
  });
  if (!a) return;
  const opts = { shape: a.shape, seed: Math.round(Number(a.seed) || 0), size: a.size, height: a.height, cells: DETAIL[a.detail] || DETAIL.Medium, style: a.style, water: !!a.water || a.shape === "Island", waterLevel: (Number(a.level) || 0) / 100 };
  if (opts.style === "Blocks") opts.cells = Math.min(opts.cells, 96); // a block is a cell: keep blocks big enough to read
  try {
    if (a.shape === "From a heightmap picture") {
      // asked only now, so the other shapes never show a file chooser
      const pic = await ctx.pickFile({ accept: ["png", "jpg", "jpeg"], title: "Heightmap picture", text: "A greyscale picture: white is high, black is low. The top of the picture is the far side." });
      if (!pic) return;
      opts.heightmap = await readHeightmap(ctx, pic);
    }
    const p = planTerrain(opts);
    await draw(ctx, `Terrain: ${a.shape.toLowerCase()}${a.shape.startsWith("From") ? "" : `, seed ${opts.seed}`}`, p.bands, p.water, opts.style === "Smooth");
    ctx.toast(`Terrain built: ${p.faces.toLocaleString()} faces. Scatter can plant trees on it.`);
  } catch (e) {
    ctx.toast("Couldn't build the terrain: " + e.message);
  }
});

sketchcraft.command("terrain-backdrop", async (ctx) => {
  const info = await ctx.run({ cmd: "info" });
  // round the model: its middle and how far it reaches (or a 50 m yard when it's empty)
  const b = info && info.ok && info.bounds;
  const mid = b ? [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, b.min[2]] : [0, 0, 0];
  const reach = b ? Math.max(10, Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1]) / 2) : 50;
  const a = await ctx.ask({
    title: "Backdrop ring",
    text: "A ring of distant mountains round the model, for renders and concept art.",
    ok: "Build",
    fields: [
      { id: "near", label: "Starts at", type: "length", value: Math.round(reach * 4), min: 1, hint: "From the model's middle." },
      { id: "far", label: "Ends at", type: "length", value: Math.round(reach * 9), min: 2 },
      { id: "height", label: "Peak height", type: "length", value: Math.round(reach * 1.6), min: 0.5 },
      { id: "seed", label: "Seed", type: "number", value: 1 },
    ],
  });
  if (!a) return;
  if (!(a.far > a.near)) return ctx.toast("The ring has to end further out than it starts.");
  try {
    const bands = planBackdrop({ at: mid, r0: a.near, r1: a.far, height: a.height, seed: Math.round(Number(a.seed) || 0) });
    await draw(ctx, "Terrain: backdrop ring", bands, null, true);
    ctx.toast("Backdrop ring built. Orbit out, or render, to see it behind the model.");
  } catch (e) {
    ctx.toast("Couldn't build the backdrop: " + e.message);
  }
});

sketchcraft.command("terrain-sample", async (ctx) => {
  try {
    const p = planTerrain({ shape: "Mountains", seed: 7, size: 160, height: 38, cells: DETAIL.Medium, style: "Smooth", water: true, waterLevel: 0.18 });
    await draw(ctx, "Terrain: sample valley", p.bands, p.water, true);
    ctx.toast("A mountain valley with a lake. Try Terrain builder… for other shapes, or Blocks for a voxel world.");
  } catch (e) {
    ctx.toast("Couldn't build the sample: " + e.message);
  }
});
