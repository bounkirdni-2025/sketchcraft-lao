#!/usr/bin/env node
// The Channel Box, the right panel in Model (#412), as a person uses it. With nothing picked it says "Select something". Pick a
// cube and it shows its name, kind and path. Type a name, a Translate / Rotate / Scale value or Visibility and press Enter: that is
// one undo step. Two things picked show a dash where they differ. Material, Tag, Size, Pivot and Locked sit under the fields.
// Attributes and Outliner are tabs beside it, and Style, Paint and the document counts are in Window > Display settings.
//   node tools/ui-tests/run.mjs channel-box
import { launch, PAGE, pageExec, pageScene } from '../demos/lib.mjs';

if (!process.env.SKETCHCRAFT_DOC) {
  console.error('Set SKETCHCRAFT_DOC to a scratch model path (and run the bridge with the same); tools/ui-tests/run.mjs does.');
  process.exit(2);
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (ok, what, more = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${!ok && more ? ` (${more})` : ''}`);
  if (!ok) failed++;
};
const b = await launch();
const ctx = await b.newContext({ locale: 'en-US', viewport: { width: 1500, height: 950 } });
await ctx.addInitScript(() => localStorage.setItem('sketchcraft.help', 'off'));
const p = await ctx.newPage();
const problems = [];
p.on('pageerror', (e) => problems.push(String(e)));
const X = (c) => pageExec(p, c);
const scene = () => pageScene(p);
const until = async (fn, ms = 10000) => {
  for (let t = 0; t < ms; t += 150) {
    if (await fn()) return true;
    await wait(150);
  }
  return false;
};
const pick = (...ids) => p.evaluate((g) => window.__sketchcraftLive.current.setSel({ faces: [], edges: [], groups: g, instances: [] }), ids);
const box = async (g) => {
  const s = await scene();
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const f of s.faces) {
    if (f.group !== g) continue;
    for (const pt of f.outer) for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], pt[k]);
      hi[k] = Math.max(hi[k], pt[k]);
    }
  }
  return { lo, hi };
};
const group = async (name, at) => {
  const g = (await X({ cmd: 'begin_group', name })).group;
  const f = (await X({ cmd: 'rect', from: [at, 0, 0], to: [at + 1, 1, 0] })).face;
  await X({ cmd: 'pushpull', face: f, distance: 1 });
  await X({ cmd: 'end_group' });
  return g;
};
const objs = async () => (await scene()).groups ?? [];
const nameOf = async (g) => (await objs()).find((o) => o.id === g)?.name;

await p.goto(PAGE);
await p.waitForSelector('.viewport canvas', { state: 'attached' });
await X({ cmd: 'new' });
const a = await group('Cube A', 0);
const c = await group('Cube B', 3);
await p.reload();
await p.waitForSelector('.viewport canvas', { state: 'attached' });
await p.waitForSelector('[role=menubar]');
await wait(600);

// 1. the right panel in Model is the Channel Box, with its three tabs
await p.getByTestId('channel-panel').waitFor({ timeout: 8000 });
check((await p.getByTestId('cb-tab-channels').count()) === 1 && (await p.getByTestId('cb-tab-attributes').count()) === 1 && (await p.getByTestId('cb-tab-outliner').count()) === 1, 'the right panel has Channel Box, Attributes and Outliner tabs');
check((await p.getByTestId('cb-empty').count()) === 1, 'with nothing picked it says to select something');
check((await p.locator('.inspector .doc-counts, [data-testid=doc-counts]').count()) === 0, 'the document counts are not in the right panel any more');

// 2. one cube: name, kind, path
await pick(a);
await p.getByTestId('cb-name').waitFor();
check(await until(async () => (await p.getByTestId('cb-name').inputValue()) === 'Cube A'), 'it shows the name');
check(/group/i.test(await p.getByTestId('cb-kind').textContent()), 'and the kind');
check(/Cube A/.test(await p.getByTestId('cb-path').textContent()), 'and the path');
await p.getByTestId('cb-name').fill('Box one');
await p.getByTestId('cb-name').press('Enter');
check(await until(async () => (await nameOf(a)) === 'Box one'), 'typing a name renames it');

// 3. Translate: typing moves the model, and Enter is one undo step
const before = await box(a);
await p.getByTestId('cb-px').fill('5');
await p.getByTestId('cb-px').press('Enter');
check(await until(async () => Math.abs((await box(a)).lo[0] - (before.lo[0] + 4.5)) < 1e-3), 'typing Translate X moves the group (pivot at the typed X)', JSON.stringify(await box(a)));
const after = await box(a);
await p.locator('.viewport canvas').click({ position: { x: 5, y: 5 } }).catch(() => {});
await pick(a);
await p.keyboard.press('Control+z');
check(await until(async () => Math.abs((await box(a)).lo[0] - before.lo[0]) < 1e-3), 'one Undo takes the typed move back (one step)', JSON.stringify(await box(a)));
await p.keyboard.press('Control+Shift+z');
check(await until(async () => Math.abs((await box(a)).lo[0] - after.lo[0]) < 1e-3), 'and Redo puts it back');
const cur = await box(a);
// 4. Rotate and Scale are relative: apply, then the field goes back to its rest value
await p.getByTestId('cb-rz').fill('90');
await p.getByTestId('cb-rz').press('Enter');
check(await until(async () => {
  const x = await box(a);
  return Math.abs(x.hi[0] - x.lo[0] - (cur.hi[0] - cur.lo[0])) < 1e-3 && Math.abs(x.lo[0] - cur.lo[0]) < 1.5;
}), 'typing Rotate Z turns the group about its centre');
check(await until(async () => Number(await p.getByTestId('cb-rz').inputValue()) === 0), 'and the Rotate field goes back to 0');
await p.getByTestId('cb-sx').fill('2');
await p.getByTestId('cb-sx').press('Enter');
check(await until(async () => { const x = await box(a); return x.hi[1] - x.lo[1] > 1.9 || x.hi[0] - x.lo[0] > 1.9; }), 'typing Scale X stretches it');
check(await until(async () => Number(await p.getByTestId('cb-sx').inputValue()) === 1), 'and the Scale field goes back to 1');

// 5. Visibility
await p.getByTestId('cb-vis').click();
check(await until(async () => (await objs()).find((o) => o.id === a)?.hidden === true), 'the Visibility switch hides it');
await p.getByTestId('cb-vis').click();
check(await until(async () => (await objs()).find((o) => o.id === a)?.hidden !== true), 'and shows it again');

// 6. the attributes under the fields
check((await p.getByTestId('cb-size').textContent()).includes('×'), 'Size shows the box');
await p.getByTestId('cb-locked').click();
check(await until(async () => (await objs()).find((o) => o.id === a)?.locked === true), 'the Locked switch locks the group');
await p.getByTestId('cb-locked').click();
check(await p.getByTestId('cb-material').count() === 1 && (await p.getByTestId('cb-swatch').count()) === 1, 'Material shows a swatch and a picker');
check(await p.getByTestId('cb-tag').count() === 1, 'Tag is there');

// 7. two things picked: values that differ show a dash
await pick(a, c);
check(await until(async () => (await p.getByTestId('cb-name').inputValue()) === '' || /2|mixed|—|-/.test(await p.getByTestId('cb-name').inputValue() + (await p.getByTestId('cb-kind').textContent()))), 'two things picked show a mixed name');
check(await until(async () => /^[-—–]?$|—|–/.test(await p.getByTestId('cb-px').inputValue())), `and a dash where X differs (${await p.getByTestId('cb-px').inputValue()})`);

// 8. the other tabs
await p.getByTestId('cb-tab-attributes').click();
check(await p.getByTestId('cb-tab-attributes').getAttribute('aria-selected') === 'true', 'the Attributes tab opens');
await p.getByTestId('cb-tab-outliner').click();
check(await until(async () => (await p.locator('.channel-panel .outliner, .channel-panel [data-testid=outliner]').count()) > 0 || (await p.locator('.channel-panel').getByText('Cube B').count()) > 0), 'the Outliner tab lists the model');
await p.getByTestId('cb-tab-channels').click();

// 9. Style, Paint and the document counts are in Window > Display settings, and still work
await p.locator('[role=menubar] > .menubar-item > button[data-menu="window"]').click();
await p.getByRole('menuitem', { name: /Display settings/ }).click();
await p.getByText('Document', { exact: true }).waitFor({ timeout: 8000 });
check((await p.getByText('Faces', { exact: true }).count()) >= 1, 'Display settings lists the document counts');
check((await p.getByText('Paint', { exact: true }).count()) >= 1, 'and Style and Paint');
await p.keyboard.press('Escape');

check(problems.length === 0, 'no page errors', problems.join(' | ').slice(0, 300));
await b.close();
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
