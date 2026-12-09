#!/usr/bin/env node
// Capture demo GIFs of SketchCraft features from the running app.
//
//   node tools/demos/capture.mjs all            every demo
//   node tools/demos/capture.mjs photo-modeling environments
//   node tools/demos/capture.mjs --list
//   node tools/demos/capture.mjs --stills [name ...]
//
// Starts the bridge and dev page if they aren't running (localhost only),
// plays each demo in tools/demos/demos/ in a headless browser, and writes
// docs/demos/<name>.gif + .mp4 and app/public/learn/<name>.gif, plus
// app/public/learn/demos.json (what the in-app Learn center shows).
//
// --stills: for each demo of a plugin (its `plugin` field), the end of the demo as one clean picture of the 3D
// view (no selection, caption or open window), written to tools/plugins/pictures/<plugin>-1.jpg for the plugin
// library (tools/plugins/build-library.mjs). Without names, every plugin demo.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { encode, IN_PAGE_ENGINE, launch, PAGE, recorder, ROOT, servers, useEnginePage } from './lib.mjs';

const dir = path.join(ROOT, 'tools/demos/demos');
const all = [];
for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.mjs')).sort()) all.push((await import(path.join(dir, f))).default);

const args = process.argv.slice(2);
if (args.includes('--list') || !args.length) {
  for (const d of all) console.log(`${d.name.padEnd(20)} ${d.title}: ${d.about}`);
  if (!args.length) console.log('\nnode tools/demos/capture.mjs all | <name> ...');
  process.exit(0);
}
const stills = args.includes('--stills');
const names = args.filter((a) => !a.startsWith('--'));
const pick = stills ? all.filter((d) => d.plugin && (!names.length || names.includes(d.name))) : args.includes('all') ? all : all.filter((d) => names.includes(d.name));
if (!pick.length) throw new Error(`no demo named ${args.join(', ')} (see --list)`);

/** a plugin's picture: the 3D view, 16:10, this size */
const STILL = { width: 960, height: 600 };
const pictures = path.join(ROOT, 'tools/plugins/pictures');

/** The 3D view as the demo leaves it, clean, cropped to 16:10 and saved as `out` (JPEG). */
async function still(page, out) {
  for (let i = 0; i < 3; i++) await page.keyboard.press('Escape'); // forms and windows
  await page.getByRole('menuitem', { name: 'Edit', exact: true }).click();
  const none = page.getByRole('menuitem', { name: 'Select none' });
  if (await none.isEnabled()) await none.click();
  else await page.keyboard.press('Escape'); // nothing selected: just close the menu
  // only the model: no caption, click ring, axis gizmo or Value box
  await page.evaluate(() => document.querySelectorAll('#demo-caption, .demo-ring, .axis-gizmo, .stage > .measure, .flipbook-bar').forEach((e) => e.remove()));
  await page.mouse.move(0, 0); // no hover outline
  await page.waitForTimeout(1200);
  const b = await page.locator('.viewport canvas').first().boundingBox();
  const h = Math.min(b.height, (b.width * STILL.height) / STILL.width);
  const w = (h * STILL.width) / STILL.height;
  const png = out.replace(/\.jpg$/, '.png');
  await page.screenshot({ path: png, clip: { x: b.x + (b.width - w) / 2, y: b.y + (b.height - h) / 2, width: w, height: h } });
  const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', png, '-vf', `scale=${STILL.width}:${STILL.height}`, '-q:v', '3', out]);
  fs.rmSync(png);
  if (r.status) throw new Error(`ffmpeg: ${r.stderr}`);
}

const stop = await servers();
const browser = await launch();
const learn = path.join(ROOT, 'app/public/learn');
const docs = path.join(ROOT, 'docs/demos');
const manifestFile = path.join(learn, 'demos.json');
const manifest = fs.existsSync(manifestFile) ? JSON.parse(fs.readFileSync(manifestFile, 'utf8')) : {};
try {
  for (const d of pick) {
    const t0 = Date.now();
    if (!IN_PAGE_ENGINE) await d.setup();
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 760 }, deviceScaleFactor: stills ? 2 : 1 });
    // the same starting look every time: what a new user sees (the Classic
    // theme and layout), Model workspace, the on-screen coach off
    await ctx.addInitScript((ws) => {
      try {
        if (sessionStorage.getItem('demo-started')) return; // keep changes a demo makes
        sessionStorage.setItem('demo-started', '1');
        localStorage.setItem('sketchcraft.skin', 'classic');
        localStorage.removeItem('sketchcraft.skinData');
        localStorage.setItem('sketchcraft.layout', 'classic');
        localStorage.setItem('sketchcraft.help', 'off');
        localStorage.setItem('sketchcraft.figure', 'person');
        localStorage.setItem('sketchcraft.workspace', ws);
        localStorage.removeItem('sketchcraft.workspaceEdits');
      } catch {
        /* fine */
      }
    }, d.workspace ?? 'model');
    const page = await ctx.newPage();
    await page.goto(PAGE);
    await page.waitForSelector('.viewport canvas', { timeout: 30000 });
    if (IN_PAGE_ENGINE) {
      // the browser engine lives in the page: the starting model is built there, once it's up
      useEnginePage(page);
      await d.setup();
    }
    await page.waitForTimeout(2000);
    const frames = fs.mkdtempSync(path.join(os.tmpdir(), `demo-${d.name}-`));
    const h = recorder(page, frames);
    const out = stills && path.join(pictures, `${d.plugin}-1.jpg`);
    // h.keep(): the demo's best moment, taken as the still (else the end of the demo)
    let kept = false;
    h.keep = async () => {
      if (stills && !kept) await still(page, out);
      kept = true;
    };
    await d.steps(h);
    if (stills) {
      await h.keep();
      await ctx.close();
      fs.rmSync(frames, { recursive: true, force: true });
      console.log(`${d.plugin}: ${path.relative(ROOT, out)}, ${Math.round(fs.statSync(out).size / 1024)} KB`);
      continue;
    }
    await h.caption('');
    await h.shot(1600);
    await ctx.close();
    const gif = path.join(learn, `${d.name}.gif`);
    await encode(h.frames, gif, { mp4: false });
    await encode(h.frames, path.join(docs, `${d.name}.gif`), { mp4: true });
    const kb = Math.round(fs.statSync(gif).size / 1024);
    manifest[d.name] = { title: d.title, about: d.about, topic: d.topic, gif: `learn/${d.name}.gif`, frames: h.frames.length, captured: new Date().toISOString().slice(0, 10) };
    console.log(`${d.name}: ${h.frames.length} frames, ${kb} KB, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
} finally {
  if (!stills) {
    fs.mkdirSync(learn, { recursive: true });
    fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));
  }
  await browser.close();
  stop();
}
