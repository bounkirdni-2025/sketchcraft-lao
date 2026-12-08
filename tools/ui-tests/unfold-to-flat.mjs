#!/usr/bin/env node
// The Unfold to flat plugin (#533), as a person uses it: select a group (or faces), File > Plugins > Unfold to flat…,
// fill in the form, Unfold. A cube, a hip roof and a cylinder come out flat with the right area, in pieces that do not
// overlap; the model is not changed; glue tabs and dashed folds; a sphere that has to be cut into more pieces; sheet
// thickness for the cut list; one Undo; the sample.
//   node tools/ui-tests/run.mjs unfold-to-flat
// It is a download, so it needs the bridge (the plugin is read from the Plugins folder): run it through run.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { launch, PAGE, pageExec, pageScene, ROOT } from '../demos/lib.mjs';

if (!process.env.SKETCHCRAFT_DOC) {
  console.error('Set SKETCHCRAFT_DOC to a scratch model path (and run the bridge with the same); tools/ui-tests/run.mjs does.');
  process.exit(2);
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
let passed = 0;
const check = (ok, what, more = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${!ok && more ? ` (${more})` : ''}`);
  if (ok) passed++;
  else failed++;
};
const near = (a, b, tol = 1e-3) => Math.abs(a - b) <= tol;
// the engine gives outlines to 0.1 mm, so areas read back from them are good to about a tenth of a percent
const close = (a, b) => Math.abs(a - b) <= 1.5e-3 * Math.max(Math.abs(a), Math.abs(b), 1);

// the plugin, installed the way a download leaves it, before the page looks for plugins
const plugins = path.join(path.dirname(process.env.SKETCHCRAFT_DOC), 'Plugins');
fs.mkdirSync(plugins, { recursive: true });
fs.cpSync(path.join(ROOT, 'core/plugins/unfold-to-flat'), path.join(plugins, 'unfold-to-flat'), { recursive: true });

const b = await launch();
const ctx = await b.newContext({ locale: 'en-US', viewport: { width: 1500, height: 950 } });
await ctx.addInitScript(() => localStorage.setItem('sketchcraft.help', 'off'));
const p = await ctx.newPage();
const problems = [];
p.on('pageerror', (e) => problems.push(String(e)));
p.on('console', (m) => m.type() === 'error' && console.log('console.error:', m.text().slice(0, 400)));
const X = (c) => pageExec(p, c);
const sel = () => p.evaluate(() => window.__sketchcraftLive.current.sel);
const screen = (pt) =>
  p.evaluate(([x, y, z]) => {
    const T = window.__sketchcraftView.current;
    const v = T.camera.position.clone().set(x, y, z).project(T.camera);
    const r = T.renderer.domElement.getBoundingClientRect();
    return [r.left + (v.x * 0.5 + 0.5) * r.width, r.top + (-v.y * 0.5 + 0.5) * r.height];
  }, pt);
const until = async (fn, ms = 10000) => {
  for (let t = 0; t < ms; t += 100) {
    if (await fn()) return true;
    await wait(100);
  }
  return false;
};
const toastText = () => p.locator('.toast').first().innerText({ timeout: 4000 }).catch(() => '');

const reload = async () => {
  await p.reload();
  await p.waitForSelector('.viewport canvas');
  await p.waitForSelector('[role=menubar]');
  await wait(600);
  await p.locator('.views button', { hasText: 'fit' }).first().click();
  await wait(500);
  await p.locator('.views button', { hasText: 'fit' }).first().click();
  await wait(400);
  await p.keyboard.press('Space'); // Select
};
const info = () => X({ cmd: 'info' });
const faces = async () => (await X({ cmd: 'faces', outlines: true })).faces;

/** the area of a flat polygon from its outline, exactly (the engine rounds the area it reports) */
const polyArea = (pts) => {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const q = pts[(i + 1) % pts.length];
    a += pts[i][0] * q[1] - q[0] * pts[i][1];
  }
  return Math.abs(a) / 2;
};
/** the area of any polygon in 3D */
const area3 = (pts) => {
  let x = 0, y = 0, z = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], c = pts[(i + 1) % pts.length];
    x += (a[1] - c[1]) * (a[2] + c[2]);
    y += (a[2] - c[2]) * (a[0] + c[0]);
    z += (a[0] - c[0]) * (a[1] + c[1]);
  }
  return Math.hypot(x, y, z) / 2;
};
/** do two convex flat polygons share area? (separating axis; touching does not count) */
const overlap = (P, Q) => {
  for (const A of [P, Q]) {
    for (let i = 0; i < A.length; i++) {
      const a = A[i], c = A[(i + 1) % A.length];
      const nx = c[1] - a[1], ny = a[0] - c[0];
      const proj = (S) => S.map((s) => s[0] * nx + s[1] * ny);
      const pp = proj(P), qq = proj(Q);
      const l = Math.hypot(nx, ny) || 1;
      if (Math.max(...pp) <= Math.min(...qq) + 1e-7 * l || Math.max(...qq) <= Math.min(...pp) + 1e-7 * l) return false;
    }
  }
  return true;
};
/** the flat faces the plugin made: [{ group, outer }], and the pieces */
const net = async () => {
  const i = await info();
  const pieces = i.groups.filter((g) => /^Piece/.test(g.name));
  const fs_ = (await faces()).filter((f) => pieces.some((g) => g.id === f.group));
  return { pieces, faces: fs_ };
};
const overlaps = (fs_) => {
  let n = 0;
  for (let i = 0; i < fs_.length; i++) for (let j = i + 1; j < fs_.length; j++) if (overlap(fs_[i].outer, fs_[j].outer)) n++;
  return n;
};

const openPlugin = async (label) => {
  await p.locator('[role=menubar] > .menubar-item > button[data-menu="file"]').click();
  await p.getByRole('menuitem', { name: /^Plugins/ }).click();
  const item = p.getByRole('menuitem', { name: label });
  if (!(await item.count())) console.log('menu has:', JSON.stringify(await p.getByRole('menuitem').allInnerTexts()));
  await item.click();
};
const form = () => p.locator('form.plugin-form');
const field = (name) => form().locator('label.plugin-field').filter({ has: p.locator('span', { hasText: new RegExp(`^${name}$`) }) });
const box = (name) => form().locator('label.plugin-check').filter({ hasText: name }).locator('input');
const setText = async (name, v) => field(name).locator('input[type=text]').fill(v);
const setCheck = async (name, on) => (on ? box(name).check() : box(name).uncheck());
const submit = () => form().locator('button[type=submit]').click();

/** run the plugin with these settings; resolves with the text of the result it shows (and closes it) */
const unfold = async (o = {}) => {
  await openPlugin(/Unfold to flat…/);
  await form().waitFor({ timeout: 15000 }).catch(async (e) => {
    console.log('no form; the toast says:', await toastText(), 'selection:', JSON.stringify(await sel()));
    throw e;
  });
  await setCheck('Glue tabs on cut edges', o.tabs ?? false);
  if (o.tab != null) await setText('Tab size', o.tab);
  await setCheck('Dash the fold lines', o.folds ?? true);
  if (o.thickness != null) await setText('Sheet thickness', o.thickness);
  await submit();
  await form().waitFor({ state: 'detached', timeout: 15000 });
  await p.locator('.plugin-result .plugin-text').waitFor({ timeout: 60000 });
  const text = await p.locator('.plugin-result .plugin-text').innerText();
  const rows = await p.locator('.plugin-result .plugin-table tbody tr').count();
  await p.keyboard.press('Escape');
  await p.locator('.plugin-result').waitFor({ state: 'detached', timeout: 10000 });
  return { text, rows };
};
/** click a point on a group to select it */
const clickGroup = async (pt) => {
  const [x, y] = await screen(pt);
  await p.mouse.click(x, y);
  await until(async () => (await sel()).groups.length === 1);
};
const undo = async (cond) => {
  await p.keyboard.press('ControlOrMeta+z');
  await until(cond);
};

/** a box, `w` x `d` x `h`, as a group */
const makeBox = async (name, w, d, h) => {
  await X({ cmd: 'begin_group', name });
  const r = await X({ cmd: 'rect', from: [0, 0, 0], to: [w, d, 0] });
  await X({ cmd: 'pushpull', face: r.face, distance: h, toward: [0, 0, 1] });
  await X({ cmd: 'end_group' });
};

await p.goto(PAGE);
await p.waitForSelector('.viewport canvas');
await wait(900);

try {
  // ---- a cube ----------------------------------------------------------------------------------------------------
  console.log('\n## a cube');
  await X({ cmd: 'new' });
  await makeBox('Cube', 1, 1, 1);
  await reload();
  await clickGroup([0.5, 0.5, 1]);
  const before = await faces();
  const beforeInfo = await info();
  let r = await unfold();
  check(/6 faces/.test(r.text) && /1 piece/.test(r.text), 'the result says 6 faces laid flat as 1 piece', r.text);
  let n = await net();
  check(n.pieces.length === 1 && n.faces.length === 6, `one piece of 6 faces (${n.pieces.length} piece, ${n.faces.length} faces)`);
  check(n.faces.every((f) => f.outer.every((q) => near(q[2], 0, 1e-9))), 'laid flat on the ground (z = 0)');
  const sum = n.faces.reduce((t, f) => t + polyArea(f.outer), 0);
  check(near(sum, 6, 1e-6), `the area is 6 m² (${sum.toFixed(6)})`);
  check(n.faces.every((f) => near(polyArea(f.outer), 1, 1e-6)), 'six squares of 1 m²');
  check(overlaps(n.faces) === 0, 'no two faces overlap');
  const minx = Math.min(...n.faces.flatMap((f) => f.outer.map((q) => q[0])));
  check(minx > 1, `it lies beside the cube, not on it (starts at x = ${minx.toFixed(2)})`);
  const edgeLens = new Set(n.faces.flatMap((f) => f.outer.map((q, i) => Math.hypot(q[0] - f.outer[(i + 1) % 4][0], q[1] - f.outer[(i + 1) % 4][1]).toFixed(4))));
  check([...edgeLens].join() === '1.0000', `every edge is 1 m (${[...edgeLens].join(', ')})`);
  const s1 = await pageScene(p);
  const dashed = s1.edgeList.filter((e) => e.draft && e.draft.line === 'dashed');
  check(dashed.length === 5, `the 5 folds of the cube net are dashed (${dashed.length} dashed edges)`);
  check(dashed.every((e) => e.a[2] === 0 && e.b[2] === 0 && near(Math.hypot(e.a[0] - e.b[0], e.a[1] - e.b[1]), 1, 1e-4)), 'each fold is a 1 m edge on the ground between two of the faces');
  const after = (await faces()).filter((f) => f.group === beforeInfo.groups[0].id);
  check(after.length === before.length && JSON.stringify(after.map((f) => f.outer)) === JSON.stringify(before.map((f) => f.outer)), 'the cube itself is not changed');

  console.log('\n## one Undo removes the net');
  await undo(async () => (await net()).pieces.length === 0);
  check((await net()).pieces.length === 0 && (await info()).faces === 6, 'Undo once: no pieces, the cube still there');
  await p.keyboard.press('ControlOrMeta+Shift+z');
  await until(async () => (await net()).pieces.length === 1);
  check((await net()).pieces.length === 1, 'and Redo brings it back');
  await undo(async () => (await net()).pieces.length === 0);

  // ---- tabs and folds -------------------------------------------------------------------------------------------------
  console.log('\n## glue tabs');
  await clickGroup([0.5, 0.5, 1]);
  r = await unfold({ tabs: true, tab: '2cm' });
  n = await net();
  const big = n.faces.filter((f) => polyArea(f.outer) > 0.5);
  const tabs = n.faces.filter((f) => polyArea(f.outer) < 0.5);
  check(big.length === 6, `the six faces are still whole (${big.length})`);
  check(tabs.length === 7, `a cube net is held by 5 folds and glued along 7 edges: 7 tabs (${tabs.length})`);
  check(overlaps(n.faces) === 0, 'tabs and faces do not overlap');
  check(close(big.reduce((t, f) => t + polyArea(f.outer), 0), 6), `the faces still add up to 6 m² (${big.reduce((t, f) => t + polyArea(f.outer), 0).toFixed(5)})`);
  await undo(async () => (await net()).pieces.length === 0);

  console.log('\n## folds not marked');
  await clickGroup([0.5, 0.5, 1]);
  await unfold({ folds: false });
  check((await pageScene(p)).edgeList.filter((e) => e.draft && e.draft.line === 'dashed').length === 0, 'with the box off no edge is dashed');
  await undo(async () => (await net()).pieces.length === 0);

  // ---- a hip roof (the sample) ----------------------------------------------------------------------------------------
  console.log('\n## a hip roof');
  await X({ cmd: 'new' });
  await reload();
  await openPlugin(/Unfold to flat: sample/);
  await until(async () => (await info()).groups.some((g) => g.name === 'Hip roof'));
  await wait(300);
  await clickGroup([2, 0.4, 3.3]);
  const roofFaces = (await faces()).filter((f) => f.group != null);
  const roofArea = roofFaces.reduce((t, f) => t + area3(f.outer), 0);
  check(roofFaces.length === 4, `the sample is 4 sloping faces (${roofFaces.length})`);
  r = await unfold();
  n = await net();
  const flatArea = n.faces.reduce((t, f) => t + polyArea(f.outer), 0);
  check(close(flatArea, roofArea) && close(roofArea, 30), `the net has the roof's area, 30 m² (${flatArea.toFixed(5)} of ${roofArea.toFixed(5)})`);
  check(n.pieces.length === 1 && n.faces.length === 4, 'one piece of 4 faces');
  check(overlaps(n.faces) === 0, 'no overlaps');
  const sortedFlat = n.faces.map((f) => polyArea(f.outer)).sort((a, c) => a - c);
  const sortedRoof = roofFaces.map((f) => area3(f.outer)).sort((a, c) => a - c);
  check(sortedFlat.every((x, i) => close(x, sortedRoof[i])), 'each face keeps its own area', `${sortedFlat.map((x) => x.toFixed(4))} vs ${sortedRoof.map((x) => x.toFixed(4))}`);

  // ---- a cylinder ---------------------------------------------------------------------------------------------------------
  console.log('\n## a cylinder');
  await X({ cmd: 'new' });
  await X({ cmd: 'begin_group', name: 'Drum' });
  const c0 = await X({ cmd: 'circle', center: [0, 0, 0], radius: 0.5, segments: 24 });
  await X({ cmd: 'pushpull', face: c0.face, distance: 1.5, toward: [0, 0, 1] });
  await X({ cmd: 'end_group' });
  await reload();
  await clickGroup([0, 0, 1.5]);
  const drum = (await faces()).filter((f) => f.group != null);
  const drumArea = drum.reduce((t, f) => t + area3(f.outer), 0);
  check(drum.length === 26 && close(drumArea, 6.2518), `the drum is 24 sides and 2 caps (${drum.length} faces, ${drumArea.toFixed(4)} m²)`);
  r = await unfold();
  n = await net();
  const drumFlat = n.faces.reduce((t, f) => t + polyArea(f.outer), 0);
  check(close(drumFlat, drumArea), `the net has the drum's area: ${drumFlat.toFixed(5)} of ${drumArea.toFixed(5)} m²`);
  check(overlaps(n.faces) === 0, 'no overlaps');
  const w = Math.max(...n.faces.flatMap((f) => f.outer.map((q) => q[0]))) - Math.min(...n.faces.flatMap((f) => f.outer.map((q) => q[0])));
  check(w > 3, `the side unrolls into a strip about the circumference wide (${w.toFixed(2)} m of ${(2 * 24 * 0.5 * Math.sin(Math.PI / 24)).toFixed(2)})`);

  // ---- the sphere: more pieces ----------------------------------------------------------------------------------------------
  console.log('\n## a sphere is cut into more pieces');
  await X({ cmd: 'new' });
  const S = 16, Rg = 8;
  const P = (i, k) => {
    const th = (Math.PI * k) / Rg, ph = (2 * Math.PI * i) / S;
    return [Math.sin(th) * Math.cos(ph), Math.sin(th) * Math.sin(ph), Math.cos(th) + 1.2];
  };
  const items = [];
  for (let k = 0; k < Rg; k++)
    for (let i = 0; i < S; i++) {
      const j = (i + 1) % S;
      items.push(k === 0 ? [P(0, 0), P(j, 1), P(i, 1)] : k === Rg - 1 ? [P(i, k), P(j, k), P(0, Rg)] : [P(i, k), P(j, k), P(j, k + 1), P(i, k + 1)]);
    }
  await X({ cmd: 'begin_group', name: 'Ball' });
  await X({ cmd: 'polygons', items });
  await X({ cmd: 'end_group' });
  await reload();
  await clickGroup([0.3, 0.2, 1.2 + Math.sqrt(1 - 0.13)]);
  const ball = (await faces()).filter((f) => f.group != null);
  const ballArea = ball.reduce((t, f) => t + area3(f.outer), 0);
  r = await unfold();
  n = await net();
  const ballFlat = n.faces.reduce((t, f) => t + polyArea(f.outer), 0);
  check(n.pieces.length > 1, `the ball is cut where its net would overlap itself: ${n.pieces.length} pieces`);
  check(close(ballFlat, ballArea), `the pieces add up to the ball's area: ${ballFlat.toFixed(5)} of ${ballArea.toFixed(5)} m²`);
  const perPiece = n.pieces.map((g) => n.faces.filter((f) => f.group === g.id));
  check(perPiece.every((fs_) => overlaps(fs_) === 0), 'no overlaps inside any piece');
  // the pieces, laid out apart: no face of one piece touches a face of another
  let across = 0;
  for (let i = 0; i < perPiece.length; i++) for (let j = i + 1; j < perPiece.length; j++) across += overlaps([...perPiece[i], ...perPiece[j]]) - overlaps(perPiece[i]) - overlaps(perPiece[j]);
  check(across === 0, 'and the pieces are laid out apart from each other');

  // ---- thickness, for the cut list ---------------------------------------------------------------------------------------------
  console.log('\n## sheet thickness');
  await X({ cmd: 'new' });
  await makeBox('Cube', 1, 1, 1);
  await reload();
  await clickGroup([0.5, 0.5, 1]);
  r = await unfold({ thickness: '3mm' });
  n = await net();
  const parts = (await X({ cmd: 'parts', ids: n.pieces.map((g) => g.id) })).parts;
  check(parts.length === 1 && near(Math.min(...parts[0].size), 0.003, 1e-6), `the piece is a 3 mm sheet the cut list can read (${parts[0] && parts[0].size.map((x) => x.toFixed(3)).join(' x ')})`);
  const solid = await X({ cmd: 'check_solid', ids: n.pieces.map((g) => g.id) });
  check(solid.solid === true, 'and it is a solid');

  // ---- the plain cases -----------------------------------------------------------------------------------------------------
  console.log('\n## cancel and nothing selected');
  await X({ cmd: 'new' });
  await makeBox('Cube', 1, 1, 1);
  await reload();
  await p.mouse.click(40, 600);
  await openPlugin(/Unfold to flat…/);
  check(/Select the faces/.test(await toastText()), 'with nothing selected it says what to do');
  await clickGroup([0.5, 0.5, 1]);
  await openPlugin(/Unfold to flat…/);
  await form().waitFor();
  check(/6 faces will be laid flat/.test(await form().locator('.plugin-text').innerText()), 'the form says how many faces will be laid flat');
  await form().getByRole('button', { name: 'Cancel' }).click();
  await wait(300);
  check((await net()).pieces.length === 0, 'cancelling builds nothing');

  console.log('\n## faces picked one by one');
  await X({ cmd: 'new' });
  await X({ cmd: 'rect', from: [0, 0, 0], to: [2, 1, 0] });
  await X({ cmd: 'rect', from: [2, 0, 0], to: [3, 1, 0] });
  await reload();
  {
    const [x, y] = await screen([0.5, 0.5, 0]);
    await p.mouse.click(x, y);
    const [x2, y2] = await screen([2.5, 0.5, 0]);
    await p.keyboard.down('Shift');
    await p.mouse.click(x2, y2);
    await p.keyboard.up('Shift');
    await until(async () => (await sel()).faces.length === 2);
    check((await sel()).faces.length === 2, 'two loose faces are selected');
    r = await unfold();
    n = await net();
    const a2 = n.faces.reduce((t, f) => t + polyArea(f.outer), 0);
    check(n.faces.length === 2 && close(a2, 3), `they unfold too: 2 faces, ${a2.toFixed(3)} m²`);
  }
} catch (err) {
  failed++;
  console.log('FAIL the story stopped:', err && err.stack ? err.stack.split('\n').slice(0, 6).join('\n') : err);
  if (process.env.SHOT_DIR) await p.screenshot({ path: path.join(process.env.SHOT_DIR, 'unfold-to-flat-fail.png') }).catch(() => {});
}
check(problems.length === 0, 'no uncaught errors in the page', problems.join(' | ').slice(0, 300));
console.log(`\n${passed} passed, ${failed} failed`);
await b.close();
process.exit(failed ? 1 : 0);
