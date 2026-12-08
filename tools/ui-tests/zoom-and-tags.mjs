#!/usr/bin/env node
// Zoom reaches what is under the pointer (#557) and the Tags panel is always there, and the Channel Box's Tag field moves a
// whole selection to a tag in one undo step (#556).
//   - from a far start, a pinch (Ctrl+wheel, as a Mac trackpad sends it) over a face gets the camera within 1 cm of it, even though
//     the orbit target is nowhere near it; the Zoom tool's drag does the same
//   - Shift+drag a box with the Zoom tool, and Ctrl+Shift+W (Cmd on a Mac), is Zoom Window
//   - the Tags panel is in the Attributes tab with nothing selected
//   - two groups picked: the Tag field shows a dash when they differ, picking a tag sets both, one undo takes both back
//   node tools/ui-tests/run.mjs zoom-and-tags
import fs from 'node:fs';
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
const shots = process.env.SHOT_DIR;
if (shots) fs.mkdirSync(shots, { recursive: true });
const b = await launch();
const ctx = await b.newContext({ locale: 'en-US', viewport: { width: 1440, height: 900 } });
await ctx.addInitScript(() => localStorage.setItem('sketchcraft.help', 'off'));
const p = await ctx.newPage();
const problems = [];
p.on('pageerror', (e) => problems.push(String(e)));
const X = (c) => pageExec(p, c);
const until = async (fn, ms = 10000) => {
  for (let t = 0; t < ms; t += 150) {
    if (await fn()) return true;
    await wait(150);
  }
  return false;
};
const shot = async (name) => shots && p.screenshot({ path: `${shots}/${name}.png` });

await p.goto(PAGE);
await p.waitForSelector('.viewport canvas', { state: 'attached' });
await X({ cmd: 'new' });
// two boxes, one far off to the side of where the camera looks
const group = async (name, at) => {
  const g = (await X({ cmd: 'begin_group', name })).group;
  const f = (await X({ cmd: 'rect', from: [at, at, 0], to: [at + 2, at + 2, 0] })).face;
  await X({ cmd: 'pushpull', face: f, distance: 2 });
  await X({ cmd: 'end_group' });
  return g;
};
const g1 = await group('near box', 0);
const g2 = await group('far box', 60);
await X({ cmd: 'tag', ids: [g1], tag: 'Walls' });
await X({ cmd: 'tag', ids: [g2], tag: 'Roof' });
await p.reload();
await p.waitForSelector('.viewport canvas', { state: 'attached' });
await p.waitForSelector('[role=menubar]');
await p.getByTestId('channel-panel').waitFor({ timeout: 8000 });
await wait(800);

// ---- the camera: far away, looking at the middle of nowhere (the orbit target is not on the box)
const view = (js, arg) => p.evaluate(js, arg);
const setCam = () =>
  view(() => {
    const T = window.__sketchcraftView.current;
    T.persp.position.set(120, -90, 70);
    T.controls.target.set(10, 10, 0);
    T.persp.near = 0.05;
    T.persp.updateProjectionMatrix();
    T.controls.update();
    T.camera = T.persp;
  });
const screenOf = (pt) =>
  view((pt) => {
    const T = window.__sketchcraftView.current;
    const r = T.renderer.domElement.getBoundingClientRect();
    const v = { x: pt[0], y: pt[1], z: pt[2] };
    const THREE_V = T.persp.position.clone();
    THREE_V.set(v.x, v.y, v.z).project(T.persp);
    return { x: r.left + (THREE_V.x * 0.5 + 0.5) * r.width, y: r.top + (-THREE_V.y * 0.5 + 0.5) * r.height };
  }, pt);
const dist = (pt) =>
  view((pt) => {
    const T = window.__sketchcraftView.current;
    return T.persp.position.distanceTo(T.persp.position.clone().set(pt[0], pt[1], pt[2]));
  }, pt);
const pinch = (x, y, dy) =>
  p.evaluate(
    ([x, y, dy]) => {
      const el = document.querySelector('.viewport canvas');
      el.dispatchEvent(new WheelEvent('wheel', { clientX: x, clientY: y, deltaY: dy, ctrlKey: true, bubbles: true, cancelable: true }));
    },
    [x, y, dy],
  );

// the top face of the far box, at its middle
const top = [61, 61, 2];
await setCam();
await p.waitForTimeout(300);
const start = await dist(top);
const at = await screenOf(top);
let shotDone = false;
for (let i = 0; i < 400; i++) {
  await pinch(at.x, at.y, -20);
  if (!shotDone && i % 4 === 0 && (await view(() => window.__sketchcraftView.current.persp.position.z)) < 2.6) {
    shotDone = true; // a close-up on the way in, the box's top and side still in view
    await p.waitForTimeout(200);
    await shot('zoom-closeup');
  }
  if (i % 40 === 0) {
    await p.waitForTimeout(30);
    if (process.env.DBG) console.log(i, await dist(top), await screenOf(top));
  }
}
await p.waitForTimeout(300);
// the top face is the plane z = 2: how far above it is the camera, and is it over the box?
const camPos = () => view(() => window.__sketchcraftView.current.persp.position.toArray());
const c1 = await camPos();
check(c1[2] > 2 && c1[2] - 2 < 0.01, `pinch toward the far box gets within 1 cm of its top face (from ${start.toFixed(0)} m to ${((c1[2] - 2) * 100).toFixed(2)} cm)`, JSON.stringify(c1));
check(c1[0] > 60 && c1[0] < 62 && c1[1] > 60 && c1[1] < 62, 'and the camera is over the box, the point under the pointer', JSON.stringify(c1));

// ---- the Zoom tool's drag
await setCam();
await p.waitForTimeout(300);
const at2 = await screenOf(top);
await view(() => window.__sketchcraftLive.current.setTool('zoom'));
for (let stroke = 0; stroke < 4; stroke++) {
  // press on the box, drag up 480 px (in), let go; again
  await p.mouse.move(at2.x, at2.y);
  await p.mouse.down();
  for (let i = 1; i <= 40; i++) await p.mouse.move(at2.x, at2.y - i * 12);
  await p.mouse.up();
}
const c2 = await camPos();
check(c2[2] > 2 && c2[2] - 2 < 0.01, `the Zoom tool's drag gets within 1 cm of the face too (${((c2[2] - 2) * 100).toFixed(2)} cm)`, JSON.stringify(c2));

// ---- zoom window: Shift+drag a box with the Zoom tool
await setCam();
await p.waitForTimeout(300);
const at3 = await screenOf(top);
await view(() => window.__sketchcraftLive.current.setTool('zoom'));
const d3a = await dist(top);
await p.keyboard.down('Shift');
await p.mouse.move(at3.x - 20, at3.y - 20);
await p.mouse.down();
await p.mouse.move(at3.x + 20, at3.y + 20, { steps: 5 });
await p.mouse.up();
await p.keyboard.up('Shift');
await p.waitForTimeout(1200);
const d3b = await dist(top);
check(d3b < d3a * 0.5, `Shift+drag a box with Zoom zooms to the box (${d3a.toFixed(1)} m to ${d3b.toFixed(1)} m)`);

// ---- the shortcut
await view(() => window.__sketchcraftLive.current.setTool('select'));
await p.mouse.move(700, 450);
await p.keyboard.press('ControlOrMeta+Shift+W');
await until(() => view(() => window.__sketchcraftLive.current.tool === 'zoomwindow'), 3000);
check(await view(() => window.__sketchcraftLive.current.tool === 'zoomwindow'), 'Ctrl+Shift+W (Cmd on a Mac) is Zoom Window');

// ---- #556: the Tags panel with nothing selected
await view(() => window.__sketchcraftLive.current.setTool('select'));
await view(() => window.__sketchcraftLive.current.setSel({ faces: [], edges: [], groups: [], instances: [] }));
await p.getByTestId('cb-tab-attributes').click();
await p.waitForTimeout(500);
const tagsList = p.locator('.otree.tags li:visible');
check(await until(async () => (await p.locator('.otree.tags .name:visible', { hasText: 'Roof' }).count()) > 0), 'the Tags panel is there with nothing selected');
check((await p.locator('.otree.tags li').count()) >= 2, 'it lists the tags');
await shot('tags-nothing-selected');

// ---- the Channel Box's Tag field, with both boxes picked
await view(([a, c]) => window.__sketchcraftLive.current.setSel({ faces: [], edges: [], groups: [a, c], instances: [] }), [g1, g2]);
await p.getByTestId('cb-tab-channels').click();
await p.getByTestId('cb-tag').waitFor({ timeout: 8000 }).catch(async () => { await shot('debug-cb'); });
check((await p.getByTestId('cb-tag').inputValue()) === '__mixed', 'the Tag field shows a dash when the two differ');
const was = (await pageScene(p)).groups.filter((g) => [g1, g2].includes(g.id)).map((g) => g.tag);
await p.getByTestId('cb-tag').selectOption('Roof');
await until(async () => (await pageScene(p)).groups.filter((g) => [g1, g2].includes(g.id)).every((g) => g.tag === 'Roof'));
const now = (await pageScene(p)).groups.filter((g) => [g1, g2].includes(g.id)).map((g) => g.tag);
check(now.every((x) => x === 'Roof'), `both picked boxes moved to Roof (was ${was.join(', ')})`, now.join(', '));
check((await p.getByTestId('cb-tag').inputValue()) === 'Roof', 'the field now shows Roof');
await shot('tag-changed-from-channel-box');
await X({ cmd: 'undo' });
await until(async () => (await pageScene(p)).groups.find((g) => g.id === g1)?.tag === 'Walls');
const back = (await pageScene(p)).groups.filter((g) => [g1, g2].includes(g.id)).map((g) => g.tag);
check(back.join() === was.join(), 'one undo puts both back', back.join(', '));

check(problems.length === 0, 'no page errors', problems.join(' | '));
await b.close();
console.log(failed ? `${failed} FAILED` : 'all passed');
process.exit(failed ? 1 : 0);
