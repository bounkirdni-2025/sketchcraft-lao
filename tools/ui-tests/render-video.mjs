#!/usr/bin/env node
// Render the animation as a video (#412), in the Render dialog as a person uses it. The Image / Animation switch only shows
// when the model has keys; Animation adds the frame range and the rate; "Render video…" asks where to save, draws every
// frame with the photoreal path tracer in the background (a live preview and "N of M frames"), and writes an .mp4 that
// only exists once it is whole; Stop leaves no file; rendering never edits the model.
//   node tools/ui-tests/run.mjs render-video
// Needs the bridge (the desktop engine) and ffmpeg, so run it through run.mjs on a scratch model.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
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
const haveFfmpeg = (() => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-render-video-'));

const b = await launch();
const ctx = await b.newContext({ locale: 'en-US', viewport: { width: 1440, height: 900 } });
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
const reload = async () => {
  await p.reload();
  await p.waitForSelector('.viewport canvas', { state: 'attached' });
  await p.waitForSelector('[role=menubar]');
  await wait(600);
};
const openRender = async () => {
  await p.locator('[role=menubar] > .menubar-item > button[data-menu="file"]').click();
  await p.getByRole('menuitem', { name: /^Render…/ }).click();
  await p.getByRole('dialog', { name: 'Render' }).waitFor();
};
const closeRender = async () => {
  await p.getByRole('dialog', { name: 'Render' }).getByRole('button', { name: 'Close' }).click();
};
const answerPath = async (file) => {
  const box = p.locator('.sheet.ask input');
  await box.waitFor({ timeout: 8000 });
  await box.fill(file);
  await box.press('Enter');
};

await p.goto(PAGE);
await p.waitForSelector('.viewport canvas', { state: 'attached' });
await X({ cmd: 'new' });
const g = (await X({ cmd: 'begin_group', name: 'Cube' })).group;
const f = (await X({ cmd: 'rect', from: [0, 0, 0], to: [1, 1, 0] })).face;
await X({ cmd: 'pushpull', face: f, distance: 1 });
await X({ cmd: 'end_group' });
// a small, quick picture
await p.evaluate(() => localStorage.setItem('sketchcraft.render', JSON.stringify({ size: 'custom', width: 96, height: 64 })));
await reload();

// 1. no keys: the dialog is as it was, with no Image / Animation switch
await openRender();
check((await p.getByTestId('render-mode').count()) === 0, 'no Image / Animation switch while the model has no keys');
check((await p.getByRole('button', { name: 'Render with Blender' }).count()) === 1, 'the Image dialog still has Render with Blender');
await closeRender();

// 2. key the cube (a move, 0 to 1 s at 24 fps): the switch appears
await X({ cmd: 'anim_key', ids: [g], time: 0, position: [0, 0, 0] });
await X({ cmd: 'anim_key', ids: [g], time: 1, position: [2, 0, 0] });
await reload();
await openRender();
check((await p.getByTestId('render-mode').count()) === 1, 'with keys, the Image / Animation switch shows');
const dlg = p.getByRole('dialog', { name: 'Render' });
check((await dlg.getByRole('button', { name: 'Render video…' }).count()) === 0, 'in Image mode there is no Render video…');
await dlg.getByRole('radio', { name: 'Animation' }).click();
check((await dlg.getByRole('button', { name: 'Render video…' }).count()) === 1, 'Animation mode offers Render video…');
const nums = dlg.getByTestId('render-frames').locator('input');
check((await nums.nth(0).inputValue()) === '0' && (await nums.nth(1).inputValue()) === '24' && (await nums.nth(2).inputValue()) === '24', 'frames default to the Animate range (0 to 24) at the model fps');
check(/saves .*mp4 \(H\.264, 1\.0 s\)/.test((await dlg.getByTestId('render-saves').textContent()) ?? ''), 'it says what it saves');

// 3. Render video…: a playable file, the model untouched
const model0 = JSON.stringify((await scene()).positions);
const mp4 = path.join(out, 'cube.mp4');
await dlg.getByTestId('render-video').click();
await answerPath(mp4);
check(await until(async () => (await dlg.getByTestId('video-progress').count()) === 1, 15000), 'a progress bar shows');
if (haveFfmpeg) {
  check(await until(() => fs.existsSync(mp4) && fs.statSync(mp4).size > 500, 120000), 'the .mp4 is written');
  check(fs.existsSync(mp4) && fs.readFileSync(mp4).subarray(4, 8).toString() === 'ftyp', 'and it is an MP4');
  const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames,pix_fmt', '-of', 'json', mp4]).toString());
  check(probe.streams[0].nb_read_frames === '25' && probe.streams[0].pix_fmt === 'yuv420p', '25 frames of yuv420p', JSON.stringify(probe));
  check(await until(async () => /Saved cube\.mp4/.test((await dlg.getByTestId('render-saves').textContent()) ?? '')), 'the dialog says it saved');
} else {
  console.log('skip the .mp4 checks: ffmpeg is not installed');
}
check(JSON.stringify((await scene()).positions) === model0, 'rendering left the model as it was');

// 4. Stop: no file, not even a half one (a bigger picture so there is time to stop)
await p.evaluate(() => localStorage.setItem('sketchcraft.render', JSON.stringify({ size: 'custom', width: 960, height: 640 })));
await closeRender();
await reload();
await openRender();
await dlg.getByRole('radio', { name: 'Animation' }).click();
await dlg.getByRole('button', { name: 'Final' }).click();
const stopped = path.join(out, 'stopped.mp4');
await dlg.getByTestId('render-video').click();
await answerPath(stopped);
await dlg.getByRole('button', { name: 'Stop' }).waitFor({ timeout: 8000 });
await wait(1500);
await dlg.getByRole('button', { name: 'Stop' }).click();
check(await until(async () => (await dlg.getByRole('button', { name: 'Render video…' }).count()) === 1, 60000), 'Stop ends the render and the button is back');
await wait(500);
check(!fs.existsSync(stopped), 'a stopped render leaves no .mp4');
check(fs.readdirSync(out).every((n) => !n.includes('stopped')), 'and no partial file beside it', fs.readdirSync(out).join(','));

check(problems.length === 0, 'no page errors', problems.join(' | ').slice(0, 300));
fs.rmSync(out, { recursive: true, force: true });
await b.close();
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
