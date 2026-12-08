#!/usr/bin/env node
// The Scatter plugin (#485), as a person uses it: select a tree and some ground, File > Plugins > Scatter…, fill in
// the form, see how many it will place, Build. Flat ground and terrain from contours; a count and a density; the same
// seed giving the same result; minimum spacing; sizes and turning; keeping out a material or a tag; the cap; one Undo.
//   node tools/ui-tests/run.mjs scatter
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
fs.cpSync(path.join(ROOT, 'core/plugins/scatter'), path.join(plugins, 'scatter'), { recursive: true });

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

/** a tree, 0.6 x 0.6 x 2, as a placed component, standing at (x, y) */
const makeTree = async (x, y) => {
  const g = (await X({ cmd: 'begin_group', name: 'Tree' })).group;
  const f = (await X({ cmd: 'rect', from: [-0.3, -0.3, 0], to: [0.3, 0.3, 0] })).face;
  await X({ cmd: 'pushpull', face: f, distance: 2, toward: [0, 0, 1] });
  await X({ cmd: 'end_group' });
  const c = await X({ cmd: 'make_component', ids: [g], name: 'Tree' });
  await X({ cmd: 'move', ids: [c.instance], by: [x, y, 0] });
  return c.instance;
};
/** a ground group: a flat rectangle of faces */
const makeGround = async (name, x0, x1, y0, y1) => {
  const g = (await X({ cmd: 'begin_group', name })).group;
  await X({ cmd: 'rect', from: [x0, y0, 0], to: [x1, y1, 0] });
  await X({ cmd: 'end_group' });
  return g;
};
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
/** click the tree, then shift+click each of the points (on the ground) */
const select = async (treePoint, groundPoints) => {
  const [x, y] = await screen(treePoint);
  await p.mouse.click(x, y);
  await until(async () => (await sel()).instances.length === 1);
  let n = 0;
  for (const gp of groundPoints) {
    const [gx, gy] = await screen(gp);
    await p.keyboard.down('Shift');
    await p.mouse.click(gx, gy);
    await p.keyboard.up('Shift');
    n++;
    await until(async () => (await sel()).groups.length + (await sel()).faces.length >= n);
  }
  return await sel();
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
const formText = () => form().locator('.plugin-text').innerText();

/** run the plugin with these settings; resolves with the preview text it showed before Build */
const scatter = async (o = {}) => {
  await openPlugin(/^Scatter…/);
  await form().waitFor({ timeout: 15000 });
  if (o.mode) await pick('Place', o.mode);
  if (o.count != null) await setText('Number', String(o.count));
  if (o.density != null) await setText('Per square metre', String(o.density));
  if (o.seed != null) await setText('Seed', String(o.seed));
  if (o.spacing != null) await setText('Minimum spacing', o.spacing);
  if (o.spin != null) await setCheck('Turn each a random way', o.spin);
  if (o.low != null) await setText('Smallest size \\(%\\)', String(o.low));
  if (o.high != null) await setText('Largest size \\(%\\)', String(o.high));
  if (o.lean != null) await setCheck('Lean to follow the surface', o.lean);
  if (o.material) await pick('Keep out: material', o.material);
  if (o.tag) await pick('Keep out: tag', o.tag);
  if (o.name) await setText('Group name', o.name);
  await submit();
  await p.locator('form.plugin-form .plugin-text', { hasText: /cop(y|ies)|most in one go|skipped|works out|Every face/ }).waitFor();
  const preview = await formText();
  if (o.cancelAtPreview) {
    await form().getByRole('button', { name: 'Cancel' }).click();
    return preview;
  }
  await submit();
  return preview;
};

/** the placed copies (all but the original tree): where each one stands, its height and its blue axis */
let mid = [0.3, 0.3, 0];
/** where the footprint centre sits in the tree's own coordinates: place one at a known spot, read it, remove it */
const calibrate = async (origId) => {
  const s = await pageScene(p);
  const def = s.instances.find((i) => i.id === origId).component;
  const r = await X({ cmd: 'place_many', component: def, center: true, spots: [{ at: [100, 100, 0] }] });
  const t = (await pageScene(p)).instances.find((i) => i.id === r.instances[0]).transform;
  mid = [0, 1, 2].map((k) => 100 * (k < 2 ? 1 : 0) - t[12 + k]);
  await X({ cmd: 'delete', ids: r.instances });
};
const copies = async (origId) => {
  const s = await pageScene(p);
  return s.instances
    .filter((i) => i.id !== origId)
    .map((i) => {
      const t = i.transform;
      // the footprint centre of the tree's own coordinates (found once, by placing one at a known spot)
      const at = [0, 1, 2].map((r) => t[12 + r] + mid[0] * t[r] + mid[1] * t[4 + r] + mid[2] * t[8 + r]);
      return { id: i.id, parent: i.parent, at, size: Math.hypot(t[8], t[9], t[10]), up: [t[8], t[9], t[10]].map((v) => v / Math.hypot(t[8], t[9], t[10])), red: [t[0], t[1], t[2]] };
    });
};
const built = async (origId, n) => {
  await until(async () => (await copies(origId)).length === n, 15000);
  return copies(origId);
};
const undo = async (origId) => {
  await p.keyboard.press('ControlOrMeta+z');
  await until(async () => (await copies(origId)).length === 0);
};
const key = (cs) => cs.map((c) => c.at.map((v) => v.toFixed(3)).join(',')).sort().join('|');

await p.goto(PAGE);
await p.waitForSelector('.viewport canvas');
await wait(900);

try {
  // ---- flat ground ----------------------------------------------------------------------------------------------
  console.log('\n## flat ground, by number');
  await X({ cmd: 'new' });
  let tree = await makeTree(-6, 10);
  await makeGround('Lawn', 0, 20, 0, 20);
  await calibrate(tree);
  await reload();
  let s0 = await select([-6, 10, 2], [[10, 10, 0]]);
  check(s0.instances.length === 1 && s0.groups.length === 1, `the tree and the lawn are selected (${JSON.stringify(s0)})`);
  let preview = await scatter({ count: 50, seed: 7 });
  check(/50 copies on 400 m²/.test(preview), 'the preview says 50 copies on 400 m²', preview);
  let cs = await built(tree, 50);
  check(cs.length === 50, `Build places 50 copies (${cs.length})`);
  check(cs.every((c) => c.at[0] > -1e-6 && c.at[0] < 20 + 1e-6 && c.at[1] > -1e-6 && c.at[1] < 20 + 1e-6 && near(c.at[2], 0, 1e-6)), 'all on the lawn, standing on it');
  const sc = await pageScene(p);
  const grp = sc.groups.find((g) => g.name === 'Scatter');
  check(!!grp && cs.every((c) => c.parent === grp.id), 'grouped together, named Scatter');
  check(cs.every((c) => near(c.up[2], 1, 1e-6)), 'upright');
  const sizes = cs.map((c) => c.size);
  check(Math.min(...sizes) >= 0.8 - 1e-6 && Math.max(...sizes) <= 1.2 + 1e-6 && Math.max(...sizes) - Math.min(...sizes) > 0.2, `sizes between 80% and 120%, and they vary (${Math.min(...sizes).toFixed(2)} to ${Math.max(...sizes).toFixed(2)})`);
  const turns = new Set(cs.map((c) => Math.round(Math.atan2(c.red[1], c.red[0]) * 20)));
  check(turns.size > 10, `each turned its own way (${turns.size} different turns)`);
  const first = key(cs);

  console.log('\n## one Undo takes them all away');
  await undo(tree);
  check((await copies(tree)).length === 0 && !(await pageScene(p)).groups.some((g) => g.name === 'Scatter'), 'Undo once: no copies and no group left');
  await p.keyboard.press('ControlOrMeta+Shift+z');
  await until(async () => (await copies(tree)).length === 50);
  check((await copies(tree)).length === 50, 'and Redo brings the 50 back');
  await undo(tree);

  console.log('\n## the seed');
  await select([-6, 10, 2], [[10, 10, 0]]);
  await scatter({ count: 50, seed: 7 });
  cs = await built(tree, 50);
  check(key(cs) === first, 'the same seed gives the same layout');
  await undo(tree);
  await select([-6, 10, 2], [[10, 10, 0]]);
  await scatter({ count: 50, seed: 8 });
  cs = await built(tree, 50);
  check(key(cs) !== first, 'another seed gives another');
  await undo(tree);

  console.log('\n## by density');
  await select([-6, 10, 2], [[10, 10, 0]]);
  preview = await scatter({ mode: 'A number per square metre', density: 0.25 });
  check(/100 copies on 400 m²/.test(preview), '0.25 per m² over 400 m² is 100 copies', preview);
  await built(tree, 100);
  await undo(tree);

  console.log('\n## minimum spacing');
  await select([-6, 10, 2], [[10, 10, 0]]);
  preview = await scatter({ count: 300, spacing: '3m' });
  const m = /(\d+) copies/.exec(preview);
  const fit = m ? +m[1] : 0;
  check(fit > 20 && fit < 300 && /didn't fit with that spacing/.test(preview), `fewer fit than were asked for, and it says so (${fit})`, preview);
  cs = await built(tree, fit);
  let least = Infinity;
  for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) least = Math.min(least, Math.hypot(cs[i].at[0] - cs[j].at[0], cs[i].at[1] - cs[j].at[1]));
  check(least >= 3 - 1e-3, `no two closer than 3 m (closest ${least.toFixed(3)})`);
  await undo(tree);

  console.log('\n## sizes and turning');
  await select([-6, 10, 2], [[10, 10, 0]]);
  await scatter({ count: 30, low: '50', high: '50', spin: false });
  cs = await built(tree, 30);
  check(cs.every((c) => near(c.size, 0.5, 1e-6)), 'a fixed size of 50%');
  check(cs.every((c) => near(c.red[0], 0.5, 1e-6) && near(c.red[1], 0, 1e-6)), 'with random turning off they all face the way the original does');
  await undo(tree);

  console.log('\n## the cap and the checks');
  await select([-6, 10, 2], [[10, 10, 0]]);
  preview = await scatter({ mode: 'A number per square metre', density: 100, cancelAtPreview: true });
  check(/most in one go is 5000/.test(preview) && (await copies(tree)).length === 0, 'a typo that would place 40000 is refused at the preview', preview);
  await openPlugin(/^Scatter…/);
  await form().waitFor();
  await setText('Smallest size \\(%\\)', '150');
  await setText('Largest size \\(%\\)', '100');
  await submit();
  await p.locator('form.plugin-form .plugin-text', { hasText: /at least the smallest/ }).waitFor();
  check(true, 'a largest size under the smallest is refused');
  await form().getByRole('button', { name: 'Back' }).click();
  await form().getByRole('button', { name: 'Cancel' }).click();
  check((await copies(tree)).length === 0, 'and nothing was placed');
  // nothing selected to scatter on
  await p.keyboard.press('Escape');
  await p.keyboard.press('ControlOrMeta+a').catch(() => {});

  // ---- keep out ---------------------------------------------------------------------------------------------------
  console.log('\n## keep out: a material and a tag');
  await X({ cmd: 'new' });
  tree = await makeTree(-6, 10);
  const west = await makeGround('West lawn', 0, 10, 0, 20);
  const east = await makeGround('East lawn', 10, 20, 0, 20);
  await X({ cmd: 'paint', ids: [east], color: [0.7, 0.55, 0.3] });
  await X({ cmd: 'tag', ids: [east], tag: 'Paths' });
  await reload();
  await select([-6, 10, 2], [[5, 10, 0], [15, 10, 0]]);
  preview = await scatter({ count: 60, cancelAtPreview: true });
  check(/60 copies on 400 m²/.test(preview), 'with nothing kept out: both lawns, 400 m²', preview);
  await select([-6, 10, 2], [[5, 10, 0], [15, 10, 0]]);
  await openPlugin(/^Scatter…/);
  await form().waitFor();
  const mats = await field('Keep out: material').locator('option').allInnerTexts();
  check(mats.length >= 2 && mats[0] === '(none)', `the form lists the model's materials (${mats.join(', ')})`);
  const tags = await field('Keep out: tag').locator('option').allInnerTexts();
  check(tags.includes('Paths'), `and its tags (${tags.join(', ')})`);
  await form().getByRole('button', { name: 'Cancel' }).click();
  preview = await scatter({ count: 60, material: mats[1] });
  check(/60 copies on 200 m²/.test(preview) && /1 face skipped/.test(preview), 'keeping out the painted material: 200 m² left, one face skipped', preview);
  cs = await built(tree, 60);
  check(cs.every((c) => c.at[0] <= 10 + 1e-6), 'every copy on the unpainted lawn');
  await undo(tree);
  await select([-6, 10, 2], [[5, 10, 0], [15, 10, 0]]);
  preview = await scatter({ count: 60, tag: 'Paths' });
  check(/60 copies on 200 m²/.test(preview), 'keeping out the Paths tag does the same', preview);
  cs = await built(tree, 60);
  check(cs.every((c) => c.at[0] <= 10 + 1e-6), 'every copy off the tagged lawn');
  await undo(tree);

  // ---- terrain from contours ----------------------------------------------------------------------------------------
  console.log('\n## terrain from contours');
  await X({ cmd: 'new' });
  await reload();
  await openPlugin(/^Scatter: sample hill/);
  await until(async () => (await pageScene(p)).instances.length === 1);
  {
    const s = await pageScene(p);
    check(s.instances.length === 1 && s.groups.length >= 1, `the sample draws a tree and a hill (${s.instances.length} tree, ${s.groups.length} groups)`);
  }
  tree = (await pageScene(p)).instances[0].id;
  await p.locator('.views button', { hasText: 'fit' }).first().click();
  await wait(500);
  await p.keyboard.press('Space');
  {
    const s = await pageScene(p);
    const t = s.instances[0].transform;
    const [x, y] = await screen([t[12] + 0.15, t[13] + 0.15, 1.2]);
    await p.mouse.click(x, y);
    await until(async () => (await sel()).instances.length === 1);
    const [hx, hy] = await screen([0, 8, 0.9]);
    await p.keyboard.down('Shift');
    await p.mouse.click(hx, hy);
    await p.keyboard.up('Shift');
    await until(async () => (await sel()).groups.length === 1);
  }
  await calibrate(tree);
  const terrain = (await sel()).groups[0];
  const fl = await X({ cmd: 'faces', group: terrain, outlines: true });
  const painted = fl.faces.filter((f) => f.material);
  check(fl.faces.length > 20 && painted.length > 0 && painted.length < fl.faces.length, `the hill has ${fl.faces.length} faces, ${painted.length} of them painted as the path`);
  preview = await scatter({ count: 150, seed: 3, material: painted[0].material });
  check(/150 copies/.test(preview) && /skipped/.test(preview), 'the preview counts the copies and the skipped path faces', preview);
  cs = await built(tree, 150);
  // each copy's base must sit on the hill's surface, and never on a painted face
  const inTri = (q, a, b, c) => {
    const d = (p1, p2, p3) => (p1[0] - p3[0]) * (p2[1] - p3[1]) - (p2[0] - p3[0]) * (p1[1] - p3[1]);
    const d1 = d(q, a, b), d2 = d(q, b, c), d3 = d(q, c, a);
    return !((d1 < -1e-6 || d2 < -1e-6 || d3 < -1e-6) && (d1 > 1e-6 || d2 > 1e-6 || d3 > 1e-6));
  };
  let onSurface = 0;
  let onPath = 0;
  for (const c of cs) {
    for (const f of fl.faces) {
      const [A, B, C] = f.outer;
      if (!inTri(c.at, A, B, C)) continue;
      const n = f.normal;
      const z = A[2] - (n[0] * (c.at[0] - A[0]) + n[1] * (c.at[1] - A[1])) / n[2];
      if (near(z, c.at[2], 0.02)) onSurface++;
      else if (process.env.DEBUG_SCATTER && onSurface < 3) console.log('off', c.at, z, f.outer);
      if (f.material) onPath++;
      break;
    }
  }
  check(onSurface >= 148, `the trees stand on the hill's surface, not at the level of the ground (${onSurface} of ${cs.length})`);
  check(onPath === 0, `none on the path (${onPath})`);
  check(cs.some((c) => c.at[2] > 1.5) && cs.some((c) => c.at[2] < 0.5), 'at every height of the hill');
  await undo(tree);
  // leaning to follow the slope
  await select_again();
  await scatter({ count: 40, lean: true, spin: false });
  cs = await built(tree, 40);
  check(cs.some((c) => c.up[2] < 0.999) && cs.every((c) => c.up[2] > 0.5), 'with lean on, trees on the slopes tilt with the ground');
} catch (err) {
  failed++;
  console.log('FAIL the story stopped:', err && err.stack ? err.stack.split('\n').slice(0, 6).join('\n') : err);
  if (process.env.SHOT_DIR) await p.screenshot({ path: path.join(process.env.SHOT_DIR, 'scatter-fail.png') }).catch(() => {});
}
check(problems.length === 0, 'no uncaught errors in the page', problems.join(' | ').slice(0, 300));
console.log(`\n${passed} passed, ${failed} failed`);
await b.close();
process.exit(failed ? 1 : 0);

/** the tree and the hill selected again (after an Undo clears nothing, but the selection may have moved) */
async function select_again() {
  const s = await sel();
  if (s.instances.length === 1 && s.groups.length === 1) return;
  throw new Error('the selection was lost: ' + JSON.stringify(s));
}
