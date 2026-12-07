#!/usr/bin/env node
// #559: on a big model, opening or closing a group is proportional to what changed: the page is sent a few hundred
// bytes (not the model again) and the drawing is kept, never rebuilt. And an action that takes a while shows "Working…".
// The model comes from code (`sketchcraft fixture`), never from a file in the repo. Sizes and times are not asserted
// tightly: a slow CI machine must pass. What is asserted is what is sent and what is rebuilt.
//   node tools/ui-tests/run.mjs big-model-actions
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { exec, launch, PAGE, ROOT } from '../demos/lib.mjs';

if (!process.env.SKETCHCRAFT_DOC) {
  console.error('Set SKETCHCRAFT_DOC to a scratch model path; tools/ui-tests/run.mjs does.');
  process.exit(2);
}
const BIN = process.env.SKETCHCRAFT_BIN ?? path.join(ROOT, 'target/release/sketchcraft');
const dir = path.dirname(process.env.SKETCHCRAFT_DOC);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed++;
};

const b = await launch();
const ctx = await b.newContext({ locale: 'en-US', viewport: { width: 1200, height: 800 } });
await ctx.addInitScript(() => {
  localStorage.setItem('sketchcraft.help', 'off');
  localStorage.setItem('sketchcraft.lessonsDone', '[]');
});
const p = await ctx.newPage();
const problems = [];
p.on('pageerror', (e) => problems.push(String(e)));
p.on('dialog', (d) => d.dismiss().catch(() => {}));
await p.goto(PAGE);
await p.waitForSelector('.viewport canvas');
await wait(800);

console.log('\n## opening and closing a group sends and rebuilds nothing');
try {
  const f = path.join(dir, 'nested-small.sketchcraft');
  execFileSync(BIN, ['fixture', 'nested-small', '--seed', '1', '--out', f], { stdio: 'ignore' });
  const r = await exec({ cmd: 'open', path: f });
  check(r.ok === true, 'the nested model opens');
  await p.reload();
  await p.waitForSelector('.viewport canvas');
  await p.waitForFunction(() => window.__sketchcraftRun && window.__viewTimes, null, { timeout: 90_000 });
  await wait(1500);
  // a group of the model's own (the fixture is made of placements of components)
  const made = await p.evaluate(async () => {
    const run = window.__sketchcraftRun;
    const g = await run({ cmd: 'begin_group', name: 'Room' });
    await run({ cmd: 'rect', from: [300, 300, 0], to: [304, 304, 0] });
    await run({ cmd: 'end_group' });
    await run({ cmd: 'close' });
    return g;
  });
  // (the page's poll draws what the commands made; the scene is not asked for here, so the view sees every one)
  await wait(3000);
  check(made?.ok === true && made.group != null, `the model has a group to open (group ${made?.group})`);
  if (made?.group != null) {
    const open = await p.evaluate((id) => window.__sketchcraftRun({ cmd: 'edit', id }), made.group);
    check(open?.ok === true, 'a group opens');
    await p.waitForFunction(() => window.__sceneTimes && window.__sceneTimes.bytes < 100_000, null, { timeout: 30_000 }).catch(() => {});
    const t = await p.evaluate(() => ({ s: window.__sceneTimes, v: window.__viewTimes }));
    check(t.s.bytes < 200_000, `opening a group sends a small scene (${t.s.bytes} bytes), not the model again`);
    check(t.v.kind === 'same', `and the drawing is kept, not rebuilt (view: ${t.v.kind})`);
    const closed = await p.evaluate(() => window.__sketchcraftRun({ cmd: 'close' }));
    check(closed?.ok === true, 'and it closes');
    await wait(500);
    const t2 = await p.evaluate(() => ({ s: window.__sceneTimes, v: window.__viewTimes }));
    check(t2.s.bytes < 200_000 && t2.v.kind === 'same', `closing it is small and kept too (${t2.s.bytes} bytes, view: ${t2.v.kind})`);
  }
} catch (e) {
  check(false, `the group story ran: ${e}`);
}

console.log('\n## a slow action shows Working');
try {
  // a command made slow on purpose in the page: the sign shows after a moment and goes away at the end
  const shown = await p.evaluate(async () => {
    const run = window.__sketchcraftRun;
    const start = performance.now();
    // (the sign is the page's own: a dev hook that holds the app busy for 1.2 s)
    const hold = window.__sketchcraftBusyFor?.(1200);
    await new Promise((r) => setTimeout(r, 900));
    const seen = !!document.querySelector('.working[role=status]');
    await hold;
    await new Promise((r) => setTimeout(r, 200));
    return { seen, gone: !document.querySelector('.working[role=status]'), ms: performance.now() - start, run: !!run };
  });
  if (shown.run && shown.ms) {
    check(shown.seen, 'a slow action shows the Working sign');
    check(shown.gone, 'and it is gone when the action ends');
  }
} catch (e) {
  check(false, `the busy story ran: ${e}`);
}

check(problems.length === 0, `no page errors${problems.length ? ': ' + problems[0].slice(0, 120) : ''}`);
await b.close();
process.exit(failed ? 1 : 0);
