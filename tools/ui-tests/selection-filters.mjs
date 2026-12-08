#!/usr/bin/env node
// The Selection filters plugin (#534), as a person uses it: File > Plugins > a filter. Keep only faces / edges, invert,
// keep a tag, select by size, select all of the same component. Selecting only highlights: the model does not change
// and the undo history is not touched (one Undo takes back the last real edit, not a selection).
//   node tools/ui-tests/run.mjs selection-filters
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
fs.cpSync(path.join(ROOT, 'core/plugins/selection-filters'), path.join(plugins, 'selection-filters'), { recursive: true });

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

const openPlugin = async (label) => {
  await p.locator('[role=menubar] > .menubar-item > button[data-menu="file"]').click();
  await p.getByRole('menuitem', { name: /^Plugins/ }).click();
  const item = p.getByRole('menuitem', { name: label });
  if (!(await item.count())) console.log('menu has:', JSON.stringify(await p.getByRole('menuitem').allInnerTexts()));
  await item.click();
};
const form = () => p.locator('form.plugin-form');
const field = (name) => form().locator('label.plugin-field').filter({ has: p.locator('span', { hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) });
const count = (s) => ({ faces: s.faces.length, edges: s.edges.length, groups: s.groups.length, instances: s.instances.length });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** run a filter that has no form: resolves once the plugin has finished */
const run = async (label) => {
  await openPlugin(label);
  await until(async () => (await p.locator('.plugin-running').count()) === 0, 15000);
};
/** run a filter with a form: set choices (by label) and numbers, then submit */
const runForm = async (label, choices = {}, numbers = {}) => {
  await openPlugin(label);
  await form().waitFor({ timeout: 15000 });
  for (const [k, v] of Object.entries(choices)) await field(k).locator('select').selectOption({ label: v });
  for (const [k, v] of Object.entries(numbers)) await field(k).locator('input').fill(String(v));
  await form().locator('button[type=submit]').click();
  await form().waitFor({ state: 'detached', timeout: 15000 });
  await until(async () => (await p.locator('.plugin-running').count()) === 0, 15000);
};
const clear = async () => {
  await p.keyboard.press('Escape');
  await until(async () => (await sel()).faces.length + (await sel()).edges.length + (await sel()).groups.length + (await sel()).instances.length === 0);
};
const settle = async (want) => {
  const ok = await until(async () => same(count(await sel()), want), 8000);
  if (!ok) console.log('selection is', JSON.stringify(count(await sel())), 'wanted', JSON.stringify(want));
  return ok;
};

await p.goto(PAGE);
try {
  await X({ cmd: 'new' }); // the suites before this one leave their models in the shared document
  await reload();
  await run(/Selection filters: sample/);
  // the sample is drawn step by step (a post, two boxes, flat faces, loose lines): wait for all of it, not the first part
  const drawn = (e) => e.faces.length === 5 && e.groups.length === 2 && e.instances.length === 3 && e.edges.length >= 20;
  await until(async () => drawn(await X({ cmd: 'entities' })), 30000);
  await reload();
  const E = await X({ cmd: 'entities' });
  const nF = E.faces.length, nE = E.edges.length, nG = E.groups.length, nI = E.instances.length;
  check(nF === 5 && nG === 2 && nI === 3 && nE >= 20, `the sample is there: ${nF} faces, ${nE} edges, ${nG} groups, ${nI} components`);
  const model = async () => JSON.stringify(await info());
  const before = await model();

  // nothing selected: "Keep only edges" selects every edge in the open group
  await run(/Keep only edges/);
  check(await settle({ faces: 0, edges: nE, groups: 0, instances: 0 }), 'with nothing selected, Keep only edges selects every edge');
  await clear();
  await run(/Keep only faces/);
  check(await settle({ faces: nF, edges: 0, groups: 0, instances: 0 }), 'Keep only faces then selects every face (and drops the edges)');
  await clear();
  await run(/Keep only groups/);
  check(await settle({ faces: 0, edges: 0, groups: nG, instances: 0 }), 'Keep only groups');
  await clear();
  await run(/Keep only components/);
  check(await settle({ faces: 0, edges: 0, groups: 0, instances: nI }), 'Keep only components');

  // a mixed selection is narrowed to one kind
  await p.keyboard.press('ControlOrMeta+a');
  await until(async () => (await sel()).faces.length > 0);
  const mixed = count(await sel());
  await run(/Keep only groups/);
  check(await settle({ faces: 0, edges: 0, groups: mixed.groups, instances: 0 }) && mixed.groups > 0, `Select All (${JSON.stringify(mixed)}) kept down to its groups`);

  // invert with nothing selected: everything in the open group
  await p.keyboard.press('Escape');
  await until(async () => (await sel()).groups.length === 0);
  await run(/Invert the selection/);
  check(await settle({ faces: nF, edges: nE, groups: nG, instances: nI }), 'with nothing selected, Invert selects everything in the open group');

  // by tag
  await clear();
  await runForm(/Keep only a tag…/, { Tag: 'Walls' });
  check(await settle({ faces: 0, edges: 0, groups: 1, instances: 0 }), 'Keep only a tag: Walls is one group');
  const walls = (await sel()).groups[0];
  check(E.groups.find((g) => g.id === walls)?.tag === 'Walls', 'and it is the one tagged Walls');

  // by size: faces under 1.2 m2 are the 0.25, 0.09 and the 1 m2 one
  await clear();
  await runForm(/Select by size…/, { Select: 'Faces', 'That are': 'Smaller than' }, { 'Face area (m²)': 1.2 });
  const small = E.faces.filter((f) => f.area < 1.2).length;
  check(await settle({ faces: small, edges: 0, groups: 0, instances: 0 }), `Select by size: ${small} faces under 1.2 m²`);
  // invert what is selected: the other kinds are left alone, the same kind flips
  await clear();
  await runForm(/Select by size…/, { Select: 'Faces', 'That are': 'Smaller than' }, { 'Face area (m²)': 1.2 });
  await settle({ faces: small, edges: 0, groups: 0, instances: 0 });
  await run(/Invert the selection/);
  check(await settle({ faces: nF - small, edges: 0, groups: 0, instances: 0 }), `Invert: the other ${nF - small} faces`);
  await clear();
  await runForm(/Select by size…/, { Select: 'Edges', 'That are': 'Larger than' }, { 'Edge length': 1 });
  const long = E.edges.filter((e) => e.length > 1).length;
  check(await settle({ faces: 0, edges: long, groups: 0, instances: 0 }), `and ${long} edges longer than 1 m`);

  // by material: the two blue faces
  await clear();
  await runForm(/Keep only a material…/, { Material: '#334dcc' });
  check(await settle({ faces: 2, edges: 0, groups: 0, instances: 0 }), 'Keep only a material: the two blue faces');

  // all of the same component: click one post
  const [px, py] = await screen([0, -3, 1]);
  await p.mouse.click(px, py);
  await until(async () => (await sel()).instances.length === 1);
  check((await sel()).instances.length === 1, 'one post is selected by a click');
  await run(/Select all of the same component/);
  check(await settle({ faces: 0, edges: 0, groups: 0, instances: nI }), 'Select all of the same component selects all the posts');

  // selecting changed nothing in the model and added nothing to undo
  check((await model()) === before, 'none of that changed the model');
  await X({ cmd: 'rect', from: [20, 20, 0], to: [21, 21, 0] });
  const withRect = (await info()).faces;
  await run(/Keep only edges/);
  await run(/Invert the selection/);
  await p.keyboard.press('ControlOrMeta+z');
  await until(async () => (await info()).faces === withRect - 1);
  check((await info()).faces === withRect - 1, 'one Undo after filtering takes back the last edit, not a selection');
} catch (err) {
  failed++;
  console.log('FAIL the story stopped:', err && err.stack ? err.stack.split('\n').slice(0, 6).join('\n') : err);
  if (process.env.SHOT_DIR) await p.screenshot({ path: path.join(process.env.SHOT_DIR, 'selection-filters-fail.png') }).catch(() => {});
}
check(problems.length === 0, 'no uncaught errors in the page', problems.join(' | ').slice(0, 300));
console.log(`\n${passed} passed, ${failed} failed`);
await b.close();
process.exit(failed ? 1 : 0);
