#!/usr/bin/env node
// Object animation (#412) as a person uses it: a model without keys and without the Animation timeline plugin has no
// dope sheet in the timeline; install the plugin and it appears; pick a cube, set keys with S, scrub and play to see the
// in-between poses (the model itself is never edited, and Stop puts it back), set a key from a typed
// value, move a key by dragging it, change its curve, and reopen the saved model with the plugin gone: the keys play.
//   node tools/ui-tests/run.mjs animation
// Needs the bridge (the desktop engine), so run it through run.mjs on a scratch model.
import fs from 'node:fs';
import path from 'node:path';
import { installDownload, launch, PAGE, pageExec, pageScene } from '../demos/lib.mjs';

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
const pluginsDir = path.join(path.dirname(process.env.SKETCHCRAFT_DOC), 'Plugins');

const b = await launch();
const ctx = await b.newContext({ locale: 'en-US', viewport: { width: 1500, height: 950 } });
await ctx.addInitScript(() => localStorage.setItem('sketchcraft.help', 'off'));
const p = await ctx.newPage();
const problems = [];
p.on('pageerror', (e) => problems.push(String(e)));
p.on('console', (m) => m.type() === 'error' && console.log('console.error:', m.text().slice(0, 400)));
const X = (c) => pageExec(p, c);
const scene = () => pageScene(p);
const sel = () => p.evaluate(() => window.__sketchcraftLive.current.sel);
const until = async (fn, ms = 10000) => {
  for (let t = 0; t < ms; t += 150) {
    if (await fn()) return true;
    await wait(150);
  }
  return false;
};
const screen = (pt) =>
  p.evaluate(([x, y, z]) => {
    const T = window.__sketchcraftView.current;
    const v = T.camera.position.clone().set(x, y, z).project(T.camera);
    const r = T.renderer.domElement.getBoundingClientRect();
    return [r.left + (v.x * 0.5 + 0.5) * r.width, r.top + (-v.y * 0.5 + 0.5) * r.height];
  }, pt);
const reload = async () => {
  await p.reload();
  await p.waitForSelector('.viewport canvas', { state: 'attached' });
  await p.waitForSelector('[role=menubar]');
  await wait(600);
  await p.locator('.views button', { hasText: 'fit' }).first().click();
  await wait(500);
  await p.keyboard.press('Space'); // Select
};
const openTimeline = async () => {
  if ((await p.locator('.timeline').count()) === 0) {
    await p.locator('[role=menubar] > .menubar-item > button[data-menu="file"]').click();
    await p.getByRole('menuitem', { name: /Timeline/ }).click();
  }
  await p.waitForSelector('.timeline');
};
const closeTimeline = async () => {
  await p.locator('.timeline .tl-close').click();
  await p.locator('.timeline').waitFor({ state: 'detached' });
};
const cubeMaxX = async () => {
  const s = await scene();
  let m = -Infinity;
  for (let i = 0; i < s.positions.length; i += 3) m = Math.max(m, s.positions[i]);
  return m;
};
const frame = () => p.getByTestId('anim-time').textContent();

await p.goto(PAGE);
await p.waitForSelector('.viewport canvas', { state: 'attached' });
await X({ cmd: 'new' });
// a 1 m cube, as a group
const g = (await X({ cmd: 'begin_group', name: 'Cube' })).group;
const f = (await X({ cmd: 'rect', from: [0, 0, 0], to: [1, 1, 0] })).face;
await X({ cmd: 'pushpull', face: f, distance: 1 });
await X({ cmd: 'end_group' });
await reload();

// 1. no plugin, no keys: the timeline is the one that was always there
await openTimeline();
check((await p.getByTestId('anim-sheet').count()) === 0, 'no dope sheet without the plugin and without keys');
await closeTimeline();

// 2. the plugin is installed: the dope sheet shows
installDownload('animation', 'animation-timeline');
await reload();
await openTimeline();
await p.getByTestId('anim-sheet').waitFor({ timeout: 8000 });
check(true, 'with the Animation timeline plugin the timeline holds the dope sheet');

const model0 = await cubeMaxX();
// 3. pick the cube, set keys with S at frame 0 and 48 (2 s at 24 fps), the second with the cube moved 5 m
const [cx, cy] = await screen([0.5, 0.5, 1]);
await p.mouse.click(cx, cy);
check(await until(async () => (await sel()).groups.length === 1), 'the cube is picked');
await p.keyboard.press('s');
await until(async () => Object.keys((await scene()).anim?.tracks ?? {}).length === 1);
let s = await scene();
check(!!s.anim?.tracks[String(g)], 'S keys the picked cube (and does not switch to the Scale tool)');
check((await p.locator('[data-testid=ds-key]').count()) === 1, 'one key shows in the cube row');
// go to frame 48 by typing in the end box, then key the cube with a typed X value
await p.getByTestId('anim-end').fill('48');
await p.getByTestId('anim-end').press('Enter');
await until(async () => (await scene()).anim?.end === 2);
// put the playhead on frame 48 by clicking the ruler's far right
const rb = await p.getByTestId('anim-ruler').boundingBox();
await p.mouse.click(rb.x + rb.width - 2, rb.y + rb.height / 2);
check(await until(async () => /Frame 48/.test(await frame())), `the playhead goes to frame 48 (${await frame()})`);
const px = p.getByTestId('anim-val-px');
await px.fill('5');
await px.press('Enter');
await until(async () => ((await scene()).anim?.tracks[String(g)]?.channels?.px ?? []).some((k) => Math.abs(k.v - 5) < 1e-9));
s = await scene();
const pxKeys = s.anim.tracks[String(g)].channels.px;
check(pxKeys.length === 2 && Math.abs(pxKeys[1].t - 2) < 1e-6 && Math.abs(pxKeys[1].v - 5) < 1e-9, 'a typed value keys that channel at the playhead', JSON.stringify(pxKeys));

// 4. scrubbing shows the in-between pose, and the model is not edited
await p.mouse.click(rb.x + 2, rb.y + rb.height / 2);
await p.getByTestId('anim-time').filter({ hasText: 'Frame 0' }).waitFor({ timeout: 5000 });
// halfway: click the middle of the ruler (span is 2 s)
await p.mouse.click(rb.x + rb.width / 2, rb.y + rb.height / 2);
check(await until(async () => (await scene()).anim_at != null && (await scene()).anim_at > 0.9), 'scrubbing shows a pose (the scene says the model is posed)');
check(await until(async () => (await cubeMaxX()) > model0 + 1.5), `the cube is drawn part of the way along (${await cubeMaxX()} from ${model0})`);
const real = await X({ cmd: 'anim_eval', time: 1 });
check(Math.abs(real.poses[0].position[0] - 2.5) < 0.6, 'the engine agrees about the in-between pose', JSON.stringify(real.poses[0].position));
check((await p.getByTestId('anim-shown').count()) === 1, 'the sheet says the model itself is not changed');

// 5. play, then Stop: the model comes back
await p.getByTestId('anim-loop').uncheck();
await p.getByTestId('anim-play').click();
check(await until(async () => (await scene()).anim_at != null), 'play shows poses');
await until(async () => !(await p.getByTestId('anim-play').textContent())?.includes('❚'), 8000);
await p.getByTestId('anim-stop').click();
check(await until(async () => (await scene()).anim_at == null), 'Stop puts the model back as it was');
check(await until(async () => Math.abs((await cubeMaxX()) - model0) < 1e-6), 'the cube is back where it was drawn');

// 6. a key can be dragged to another frame, and its curve changed
await p.getByTestId('anim-row-' + g).click();
const chanKeys = p.locator('[data-testid=ds-key][data-ch=px]');
check(await until(async () => (await chanKeys.count()) === 2), 'opening the row lists the X key of each');
const kb = await chanKeys.nth(1).boundingBox();
await p.mouse.move(kb.x + kb.width / 2, kb.y + kb.height / 2);
await p.mouse.down();
await p.mouse.move(kb.x + kb.width / 2 - rb.width / 2, kb.y + kb.height / 2, { steps: 6 });
await p.mouse.up();
check(
  await until(async () => ((await scene()).anim?.tracks[String(g)]?.channels?.px ?? []).some((k) => k.t > 0.9 && k.t < 1.1 && Math.abs(k.v - 5) < 1e-9)),
  'dragging a key moves it to another frame',
);
await p.getByTestId('anim-interp').selectOption('stepped');
check(await until(async () => ((await scene()).anim?.tracks[String(g)]?.channels?.px ?? []).some((k) => k.interp === 'stepped')), 'the key inspector changes the curve');
await p.getByTestId('anim-delete-key').click();
check(await until(async () => ((await scene()).anim?.tracks[String(g)]?.channels?.px ?? []).length === 1), 'Delete removes the picked key');

// 7. the plugin's Set key… command works without the dope sheet's S
await p.locator('[role=menubar] > .menubar-item > button[data-menu="file"]').click();
await p.getByRole('menuitem', { name: /^Plugins/ }).click();
check((await p.getByRole('menuitem', { name: /Set key/ }).count()) === 1, 'File > Plugins lists Set key…');
await p.keyboard.press('Escape');
await p.keyboard.press('Escape');

// 7b. the graph editor draws the engine's curve for a channel, its keys can be picked, and the sheet comes back
await p.getByTestId('anim-graph-toggle').click();
await p.getByTestId('anim-graph').waitFor({ timeout: 8000 });
check(await until(async () => (await p.getByTestId('anim-graph-curve').getAttribute('d'))?.startsWith('M')), 'the graph shows a curve');
const gkeys = await p.getByTestId('anim-graph-key').count();
check(gkeys >= 1, 'with the channel keys on it', `${gkeys}`);
await p.getByTestId('anim-graph-key').first().dispatchEvent('pointerdown');
check(await p.getByTestId('anim-key-inspector').count() === 1, 'picking a graph key opens the key inspector');
await p.getByTestId('anim-graph-toggle').click();
await p.getByTestId('anim-sheet').waitFor({ timeout: 8000 });
check(await p.getByTestId('anim-graph').count() === 0, 'the graph toggles off to the dope sheet');

// 7c. export: the engine renders the posed frames to a GIF; the model stays as it was
const gif = path.join(path.dirname(process.env.SKETCHCRAFT_DOC), 'anim-story.gif');
fs.rmSync(gif, { force: true });
const keysBefore = JSON.stringify((await scene()).anim);
await p.getByTestId('anim-export').click();
await p.locator('.ask input').fill(gif);
await p.locator('.ask .btn').first().click();
check(await until(() => fs.existsSync(gif) && fs.statSync(gif).size > 100, 30000), 'Export writes a GIF');
check(fs.existsSync(gif) && fs.readFileSync(gif).subarray(0, 3).toString() === 'GIF', 'and it is a GIF file');
check(JSON.stringify((await scene()).anim) === keysBefore, 'the keys are as they were');

// 8. close the timeline: nothing stays posed
await closeTimeline();
check(await until(async () => (await scene()).anim_at == null), 'closing the timeline leaves the model as it was');

// 9. save, remove the plugin, reopen: a model that has keys still shows its dope sheet and plays
fs.rmSync(path.join(pluginsDir, 'animation-timeline'), { recursive: true, force: true });
await reload();
await openTimeline();
await p.getByTestId('anim-sheet').waitFor({ timeout: 8000 });
check(true, 'without the plugin, a model that has keys still shows the dope sheet');
await p.getByTestId('anim-play').click();
check(await until(async () => (await scene()).anim_at != null), 'and it plays: the poses show');

check(problems.length === 0, 'no page errors', problems.join(' | ').slice(0, 300));
await b.close();
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
