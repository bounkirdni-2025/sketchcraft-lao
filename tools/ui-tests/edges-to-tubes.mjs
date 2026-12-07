#!/usr/bin/env node
// The Edges to tubes plugin (#532), as a person uses it: select edges, File > Plugins > Edges to tubes…, fill in the
// form, Make tubes. A run with corners, an arc and a stair rail path in 3D; round and square; mitred and separate;
// open, capped and rounded ends; one group each or all in one; removing the originals; the caps; one Undo; the sample.
//   node tools/ui-tests/run.mjs edges-to-tubes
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

// the plugin, installed the way a download leaves it, before the page looks for plugins
const plugins = path.join(path.dirname(process.env.SKETCHCRAFT_DOC), 'Plugins');
fs.mkdirSync(plugins, { recursive: true });
fs.cpSync(path.join(ROOT, 'core/plugins/edges-to-tubes'), path.join(plugins, 'edges-to-tubes'), { recursive: true });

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
const mid = (e) => [(e.a[0] + e.b[0]) / 2, (e.a[1] + e.b[1]) / 2, (e.a[2] + e.b[2]) / 2];
const len = (e) => Math.hypot(e.a[0] - e.b[0], e.a[1] - e.b[1], e.a[2] - e.b[2]);

/** the three paths of the test model: a bent run (y 0), an arc (y 4) and a stair rail path in 3D (y 8) */
const drawPaths = async () => {
  await X({ cmd: 'line', points: [[0, 0, 1], [3, 0, 1], [3, 2, 1], [5, 2, 1.8]] });
  await X({ cmd: 'arc', start: [0, 4, 1], end: [4, 4, 1], bulge: 1, segments: 20 });
  await X({ cmd: 'line', points: [[0, 8, 1], [1, 8, 1], [3.4, 8, 2.2], [4.4, 8, 2.2]] });
};
/** click the first edge, shift+click the rest; a curve is selected whole by one click on it */
const selectEdges = async (edges, want) => {
  let first = true;
  for (const e of edges) {
    const [x, y] = await screen(mid(e));
    if (!first) await p.keyboard.down('Shift');
    await p.mouse.click(x, y);
    if (!first) await p.keyboard.up('Shift');
    first = false;
  }
  await until(async () => (await sel()).edges.length >= want);
  return await sel();
};
/** the edges of a drawing (loose ones, not part of a group), the arc as one entry per edge */
const looseEdges = async () => (await pageScene(p)).edgeList.filter((e) => e.group == null);
const selectAllPaths = async () => {
  const es = await looseEdges();
  const arc = es.filter((e) => e.a[1] > 3.5 && e.a[1] < 5.01 && e.b[1] > 3.5 && e.b[1] < 5.01);
  const bent = es.filter((e) => e.a[1] < 3 && e.b[1] < 3);
  const rail = es.filter((e) => e.a[1] > 7.5 && e.b[1] > 7.5);
  // click one edge of the arc (it comes whole), and every edge of the others
  const s = await selectEdges([arc[10], ...bent, ...rail], arc.length + bent.length + rail.length);
  check(s.edges.length === 26, `(26 edges are selected: ${s.edges.length})`);
  return { s, arc, bent, rail };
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
const pick = async (name, v) => field(name).locator('select').selectOption(v);
const setCheck = async (name, on) => (on ? box(name).check() : box(name).uncheck());
const submit = () => form().locator('button[type=submit]').click();

/** run the plugin with these settings (resolves once the form has closed) */
const makeTubes = async (o = {}) => {
  await openPlugin(/Edges to tubes…/);
  await form().waitFor({ timeout: 15000 });
  await pick('Shape', o.shape ?? 'Round');
  if (o.diameter != null) await setText('Diameter', o.diameter);
  if (o.width != null) await setText('Width', o.width);
  if (o.height != null) await setText('Height', o.height);
  if (o.sides != null) await setText('Sides around', String(o.sides));
  await pick('Corners', o.corners ?? 'Mitred (joined)');
  await pick('Ends', o.ends ?? 'Capped');
  await pick('Groups', o.groups ?? 'Each run in its own group');
  await setCheck('Remove the original edges', o.remove ?? false);
  await submit();
  await form().waitFor({ state: 'detached', timeout: 15000 });
  // it has started once a tube group is there, and finished once the window stops saying the plugin is running
  await until(async () => (await info()).groups.some((g) => /^Tube/.test(g.name)), 20000);
  await until(async () => (await p.locator('.plugin-running').count()) === 0, 30000);
};

/** the model's check, and the groups with the faces they hold */
const checkIt = () => X({ cmd: 'check' });
const groupsNamed = async (re) => (await checkIt()).groups.filter((g) => re.test(g.name));
const tubeVolume = async (id) => (await X({ cmd: 'volume', id })).volume;
const info = () => X({ cmd: 'info' });
const solidAll = async () => {
  const ids = (await info()).groups.map((g) => g.id);
  const s = await X({ cmd: 'check_solid', ids });
  return s.solid && !s.open_edges.length && !s.inconsistent_edges.length && !s.non_manifold_edges.length && !s.inward_shells.length;
};
const undo = async (until0) => {
  await p.keyboard.press('ControlOrMeta+z');
  await until(until0);
};

await p.goto(PAGE);
await p.waitForSelector('.viewport canvas');
await wait(900);

try {
  // ---- round tubes: a bent run, an arc and a stair rail ---------------------------------------------------------
  console.log('\n## round tubes along a bent run, an arc and a stair rail');
  await X({ cmd: 'new' });
  await drawPaths();
  await reload();
  const { s: s0, arc, bent, rail } = await selectAllPaths();
  check(arc.length === 20 && bent.length === 3 && rail.length === 3, `the test model has 20 arc edges, 3 bent and 3 rail edges (${arc.length}/${bent.length}/${rail.length})`);
  check(s0.edges.length === 26, `all 26 edges are selected (${s0.edges.length})`);
  const before = (await info()).edges;
  await makeTubes({ diameter: '10cm', sides: 12 });
  check(await until(async () => (await groupsNamed(/^Tube/)).length === 3), 'one group for each of the three runs');
  const gs = await groupsNamed(/^Tube/);
  check(gs.length === 3 && gs.every((g) => g.closed), `every tube is a closed shell (${gs.map((g) => g.closed).join(',')})`);
  check(await solidAll(), 'check_solid: solid, no open, inconsistent or shared edges');
  const model = await checkIt();
  // the bent run: 3 edges, 8.25 m of path... 3 + 2 + sqrt(4 + 0.64) m
  const lens = [bent, arc, rail].map((es) => es.reduce((t, e) => t + len(e), 0));
  const names = gs.map((g) => g.name).sort();
  const vols = [];
  for (const g of (await info()).groups) vols.push({ name: g.name, v: await tubeVolume(g.id) });
  // a 12-sided tube 10 cm across has the area of a 12-gon of circumradius 0.05; the mitres give back what they take
  const area = 0.5 * 12 * 0.05 * 0.05 * Math.sin((2 * Math.PI) / 12);
  const total = vols.reduce((t, x) => t + x.v, 0);
  const pathLen = lens.reduce((t, l) => t + l, 0);
  check(Math.abs(total / area - pathLen) < 0.05 * pathLen, `the tubes hold about the volume of their paths: ${(total / area).toFixed(2)} m of tube for ${pathLen.toFixed(2)} m of path`);
  check(names.join() === 'Tube 1,Tube 2,Tube 3', `named Tube 1, 2 and 3 (${names.join(', ')})`);
  const bb = model.bounds;
  check(near(bb.min[2], 0.95, 0.02) && near(bb.max[2], 2.25, 0.02), `a stair rail rises with its path: tubes from z ${bb.min[2].toFixed(2)} to ${bb.max[2].toFixed(2)}`);
  check((await info()).edges > before, 'the original edges are still there');

  console.log('\n## one Undo takes them all away');
  await undo(async () => (await groupsNamed(/^Tube/)).length === 0);
  check((await groupsNamed(/^Tube/)).length === 0 && (await info()).edges === before, 'Undo once: no tubes and the edges as they were');
  await p.keyboard.press('ControlOrMeta+Shift+z');
  await until(async () => (await groupsNamed(/^Tube/)).length === 3);
  check((await groupsNamed(/^Tube/)).length === 3, 'and Redo brings the three back');
  await undo(async () => (await groupsNamed(/^Tube/)).length === 0);

  // ---- square, all in one group, remove the originals ---------------------------------------------------------------
  console.log('\n## square tubes, all in one group, originals removed');
  await selectAllPaths();
  await makeTubes({ shape: 'Square', width: '6cm', height: '4cm', groups: 'All in one group', remove: true });
  await until(async () => (await groupsNamed(/^Tubes$/)).length === 1);
  {
    const i = await info();
    check(i.groups.some((g) => g.name === 'Tubes') && i.groups.filter((g) => /^Tube \d$/.test(g.name)).length === 3, `a group called Tubes holding the three tubes (${i.groups.map((g) => g.name).join(', ')})`);
    check(await solidAll(), 'every square tube is solid too');
    const es = await looseEdges();
    check(es.length === 0, `the original edges are gone (${es.length} loose edges left)`);
    // a square tube on the level run: 6 cm across, 4 cm up
    const g1 = i.groups.find((g) => g.name === 'Tube 1');
    const sc = await pageScene(p);
    check(!!g1 && sc.faces.length > 0, 'the tubes are faces in the scene');
  }
  await undo(async () => (await groupsNamed(/^Tube/)).length === 0);
  check((await looseEdges()).length === 26, 'Undo brings the 26 edges back with the tubes gone');

  // ---- separate pieces, rounded ends ---------------------------------------------------------------------------------
  console.log('\n## separate pieces with rounded ends');
  await selectAllPaths();
  await makeTubes({ diameter: '8cm', sides: 12, corners: 'Separate pieces', ends: 'Rounded' });
  await until(async () => (await groupsNamed(/^Tube/)).length >= 3);
  {
    const i = await info();
    const pieces = i.groups.filter((g) => /^Piece/.test(g.name)).length;
    check(pieces === 26, `every edge is a tube of its own: 26 pieces (${pieces})`);
    check(await solidAll(), 'each piece is a closed solid, even where two ends meet');
  }
  await undo(async () => (await groupsNamed(/^Tube/)).length === 0);

  // ---- open ends --------------------------------------------------------------------------------------------------
  console.log('\n## open ends');
  await selectAllPaths();
  await makeTubes({ diameter: '8cm', sides: 12, ends: 'Open' });
  await until(async () => (await groupsNamed(/^Tube/)).length === 3);
  {
    const gs2 = await groupsNamed(/^Tube/);
    check(gs2.length === 3 && gs2.every((g) => !g.closed), 'open ends leave the tubes open (not solid)');
  }
  await undo(async () => (await groupsNamed(/^Tube/)).length === 0);

  // ---- the caps ------------------------------------------------------------------------------------------------------
  console.log('\n## too many edges in one run');
  await X({ cmd: 'new' });
  // two arcs end to end, 360 and 200 edges: one run of 560 (the most a single arc takes is 360)
  await X({ cmd: 'arc', start: [0, 0, 1], end: [30, 0, 1], bulge: 5, segments: 360 });
  await X({ cmd: 'arc', start: [30, 0, 1], end: [60, 0, 1], bulge: 5, segments: 200 });
  await reload();
  {
    const es = await looseEdges();
    const s1 = await selectEdges([es.find((e) => e.a[0] < 15), es.find((e) => e.a[0] > 45)], es.length);
    check(s1.edges.length === 560, `both arcs, 560 edges, are selected (${es.length} drawn, ${s1.edges.length} selected)`);
    await openPlugin(/Edges to tubes…/);
    const t = await toastText();
    check(/560 edges/.test(t) && /most in a run is 500/.test(t), `a run of 560 edges is refused, saying why`, t.slice(0, 120));
    check((await form().count()) === 0, 'and no form was shown');
    check((await info()).groups.length === 0, 'nothing was built');
  }

  // ---- cancelling ------------------------------------------------------------------------------------------------------
  console.log('\n## cancel');
  await X({ cmd: 'new' });
  await X({ cmd: 'line', points: [[0, 0, 1], [3, 0, 1]] });
  await reload();
  {
    const es = await looseEdges();
    await selectEdges(es, 1);
    await openPlugin(/Edges to tubes…/);
    await form().waitFor();
    check(/1 edge in 1 run/.test(await form().locator('.plugin-text').innerText()), 'the form says what is selected: 1 edge in 1 run');
    await form().getByRole('button', { name: 'Cancel' }).click();
    await wait(300);
    check((await info()).groups.length === 0, 'cancelling builds nothing');
  }
  console.log('\n## nothing selected');
  await p.keyboard.press('Escape');
  await p.mouse.click(40, 600);
  await until(async () => (await sel()).edges.length === 0);
  await openPlugin(/Edges to tubes…/);
  {
    const t = await toastText();
    check(/Select the edges/.test(t), `with no edges selected it says what to do (${t.slice(0, 70)})`);
  }

  // ---- the sample ------------------------------------------------------------------------------------------------------
  console.log('\n## the sample');
  await X({ cmd: 'new' });
  await reload();
  await openPlugin(/Edges to tubes: sample rail/);
  await until(async () => (await looseEdges()).length === 26);
  {
    const es = await looseEdges();
    check(es.length === 26, `the sample draws a bent run, an arc and a stair rail path: 26 edges (${es.length})`);
    check(es.some((e) => !near(e.a[2], e.b[2], 1e-6)), 'one of them rises (the stair rail)');
  }
} catch (err) {
  failed++;
  console.log('FAIL the story stopped:', err && err.stack ? err.stack.split('\n').slice(0, 6).join('\n') : err);
  if (process.env.SHOT_DIR) await p.screenshot({ path: path.join(process.env.SHOT_DIR, 'edges-to-tubes-fail.png') }).catch(() => {});
}
check(problems.length === 0, 'no uncaught errors in the page', problems.join(' | ').slice(0, 300));
console.log(`\n${passed} passed, ${failed} failed`);
await b.close();
process.exit(failed ? 1 : 0);
