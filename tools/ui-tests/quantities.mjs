#!/usr/bin/env node
// The Quantities plugin (#544), as a person uses it: File > Plugins > Quantities: sample room builds a 4 × 5 m room;
// Quantities: report… groups it by tag, asks a price for each row, and shows the table (count, area, volume, length,
// cost) with Copy table and Save CSV; Quantities: report again gives the same table with no questions, after a reload
// too (the prices live in the model); with a wall selected, the report measures just it.
//   node tools/ui-tests/run.mjs quantities
// A download, so it needs the bridge (the plugin is read from the Plugins folder): run it through run.mjs.
// SHOT_DIR=… saves pictures of the kitchen and its cut list there.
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

const plugins = path.join(path.dirname(process.env.SKETCHCRAFT_DOC), 'Plugins');
fs.mkdirSync(plugins, { recursive: true });
fs.cpSync(path.join(ROOT, 'core/plugins/quantities'), path.join(plugins, 'quantities'), { recursive: true });

const b = await launch();
const ctx = await b.newContext({ locale: 'en-US', viewport: { width: 1500, height: 950 }, permissions: ['clipboard-read', 'clipboard-write'] });
await ctx.addInitScript(() => localStorage.setItem('sketchcraft.help', 'off'));
const p = await ctx.newPage();
const problems = [];
p.on('pageerror', (e) => problems.push(String(e)));
p.on('console', (m) => m.type() === 'error' && console.log('console.error:', m.text().slice(0, 400)));
const X = (c) => pageExec(p, c);
const sel = () => p.evaluate(() => window.__sketchcraftLive.current.sel);
const until = async (fn, ms = 20000) => {
  for (let t = 0; t < ms; t += 100) {
    if (await fn()) return true;
    await wait(100);
  }
  return false;
};
const parts = async () => (await X({ cmd: 'parts' })).parts ?? [];
const shot = async (name) => process.env.SHOT_DIR && (fs.mkdirSync(process.env.SHOT_DIR, { recursive: true }), p.screenshot({ path: path.join(process.env.SHOT_DIR, name) }));
const reload = async () => {
  await p.reload();
  await p.waitForSelector('.viewport canvas');
  await p.waitForSelector('[role=menubar]');
  await wait(600);
  await p.keyboard.press('Space'); // Select
};
const fit = async () => {
  await p.locator('.views button', { hasText: 'fit' }).first().click();
  await wait(500);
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
const setText = async (name, v) => field(name).locator('input[type=text]').fill(v);
const pick = async (name, v) => field(name).locator('select').selectOption(v);
const submit = () => form().locator('button[type=submit]').click();
const toast = () => p.locator('.toast, [role=status]').allInnerTexts();
const screen = (pt) =>
  p.evaluate(([x, y, z]) => {
    const T = window.__sketchcraftView.current;
    const v = T.camera.position.clone().set(x, y, z).project(T.camera);
    const r = T.renderer.domElement.getBoundingClientRect();
    return [r.left + (v.x * 0.5 + 0.5) * r.width, r.top + (-v.y * 0.5 + 0.5) * r.height];
  }, pt);

await p.goto(PAGE);
await p.waitForSelector('.viewport canvas');
await wait(900);

const result = () => p.locator('.plugin-result');
const cells = async () => {
  const rows = result().locator('tbody tr');
  const n = await rows.count();
  const out = [];
  for (let i = 0; i < n; i++) out.push(await rows.nth(i).locator('td').allInnerTexts());
  return out;
};
const rowOf = (rows, name) => rows.find((r) => r[0] === name) ?? [];
const priceBox = () => form().locator('label.plugin-check').filter({ hasText: 'Type or change unit prices' }).locator('input[type=checkbox]');
const basis = (section) => block(section).locator('xpath=following-sibling::div[1]').locator('select');
const block = (section) => form().locator('.plugin-block').filter({ has: p.locator('.plugin-section', { hasText: new RegExp(`^${section}$`) }) });
const closeResult = async () => {
  await p.keyboard.press('Escape');
  await result().waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
};

try {
  console.log('\n## the sample room');
  await X({ cmd: 'new' });
  await reload();
  await openPlugin(/^Quantities: sample room/);
  await until(async () => ((await X({ cmd: 'info' })).groups ?? []).length >= 6, 30000);
  const info = await X({ cmd: 'info' });
  check(info.groups.length === 6 && info.instances.length === 3, `a slab, four walls and a rug as groups, and three windows (${info.groups.length} groups, ${info.instances.length} windows)`);
  await fit();
  await p.keyboard.press('Escape');
  await shot('room.png');

  console.log('\n## the report, with prices');
  await openPlugin(/^Quantities: report…/);
  await form().waitFor({ timeout: 15000 });
  await shot('form-report.png');
  check((await field('Group by').locator('select').inputValue()) === 'Tag', 'it groups by tag unless told otherwise');
  check(await priceBox().isChecked(), 'and offers to type prices the first time');
  await submit();
  await p.locator('form.plugin-form', { hasText: 'Quantities: prices' }).waitFor({ timeout: 15000 });
  const sections = await form().locator('.plugin-section').allInnerTexts();
  check(sections.join('|').toLowerCase() === 'walls|structure|windows|furnishing', `one row a tag, the biggest first (${sections.join(', ')})`);
  await block('Walls').locator('input[type=text]').fill('4');
  await block('Structure').locator('input[type=text]').fill('120');
  await basis('Structure').selectOption({ label: 'per m³' });
  await block('Windows').locator('input[type=text]').fill('300');
  await basis('Windows').selectOption({ label: 'each' });
  await shot('form-prices.png');
  await submit();
  await result().waitFor({ timeout: 15000 });
  let rows = await cells();
  console.log('table:', JSON.stringify(rows));
  const head = await result().locator('thead th').allInnerTexts();
  check(head.join('|') === 'Tag|Count|Area (m²)|Volume (m³)|Length (m)|Price|Per|Cost|Notes', `units are in the header (${head.join(' | ')})`);
  check(rowOf(rows, 'Structure').slice(1, 5).join('|') === '1|43.60|4.000|36.80', `the slab: 43.6 m², 4 m³ (4 × 5 × 0.2) and 36.8 m of edge (${rowOf(rows, 'Structure').join(' | ')})`);
  check(rowOf(rows, 'Structure')[7] === '480.00', 'at 120 per m³ that is 480.00');
  check(rowOf(rows, 'Walls')[3] === '8.600' && rowOf(rows, 'Walls')[7] === '387.52', `four walls: 8.6 m³, 96.88 m² at 4 a m² is 387.52 (${rowOf(rows, 'Walls')[7]})`);
  check(rowOf(rows, 'Windows')[1] === '3' && rowOf(rows, 'Windows')[7] === '900.00', 'three windows at 300 each: 900.00');
  check(rowOf(rows, 'Furnishing')[3] === '—' && rowOf(rows, 'Furnishing')[8] === 'not solid', 'the rug has no volume, and says "not solid"');
  check(rowOf(rows, 'Total')[7] === '1767.52', `the total cost is 480 + 387.52 + 900 (${rowOf(rows, 'Total')[7]})`);
  await shot('report-by-tag.png');

  console.log('\n## copy and CSV');
  await result().getByRole('button', { name: /Copy table/ }).click();
  await wait(300);
  const clip = await p.evaluate(() => navigator.clipboard.readText()).catch(() => '');
  check(clip.startsWith('Tag\tCount\tArea (m²)'), 'Copy table puts the table on the clipboard, tab separated', clip.slice(0, 60));
  check(await result().getByRole('button', { name: /Save CSV/ }).count() === 1, 'and Save CSV is there');
  await closeResult();

  console.log('\n## one click next time');
  await reload();
  await openPlugin(/^Quantities: report again/);
  await result().waitFor({ timeout: 15000 });
  check(!(await form().count()), 'no questions');
  rows = await cells();
  check(rowOf(rows, 'Total')[7] === '1767.52', 'the same prices, after a reload: the model kept them');
  await closeResult();

  console.log('\n## by material, from the form');
  await openPlugin(/^Quantities: report…/);
  await form().waitFor({ timeout: 15000 });
  check(!(await priceBox().isChecked()), 'prices are not asked again once there are some');
  await pick('Group by', 'Material');
  await submit();
  await result().waitFor({ timeout: 15000 });
  rows = await cells();
  check(rowOf(rows, 'Floor tile')[2] === '20.00', `the floor is the slab's top face: 4 × 5 = 20.00 m² of tile (${rowOf(rows, 'Floor tile')[2]})`);
  await shot('report-by-material.png');
  await closeResult();

  console.log('\n## the selection');
  await fit();
  await p.keyboard.press('Space');
  const [wx, wy] = await screen([2.0, 0, 1.2]); // the south wall, between its windows
  await p.mouse.click(wx, wy);
  await until(async () => (await sel()).groups.length === 1, 3000);
  const picked = (await sel()).groups.length;
  if (picked === 1) {
    await openPlugin(/^Quantities: report…/);
    await form().waitFor({ timeout: 15000 });
    check((await field('Measure').locator('select').inputValue()).startsWith('Selection'), 'with something selected it measures the selection');
    await pick('Group by', 'Tag');
    await priceBox().uncheck();
    await submit();
    await result().waitFor({ timeout: 15000 });
    rows = await cells();
    check(rowOf(rows, 'Walls')[1] === '1' && rowOf(rows, 'Walls')[2] === '22.60', `just the south wall: 22.60 m² (${rowOf(rows, 'Walls').join(' | ')})`);
    await closeResult();
  } else console.log('note: could not select a wall from the page; the selection is covered by app/tests/quantities.test.ts');
} catch (err) {
  failed++;
  console.log('FAIL the story stopped:', err && err.stack ? err.stack.split('\n').slice(0, 6).join('\n') : err);
  if (process.env.SHOT_DIR) await p.screenshot({ path: path.join(process.env.SHOT_DIR, 'quantities-fail.png') }).catch(() => {});
}
check(problems.length === 0, 'no uncaught errors in the page', problems.join(' | ').slice(0, 300));
console.log(`\n${passed} passed, ${failed} failed`);
await b.close();
process.exit(failed ? 1 : 0);
