import { installDownload } from '../lib.mjs';
import { exec } from '../lib.mjs';

// The desk lamp animation playing, then the Render window's Animation mode that turns it into an .mp4.
export default {
  name: 'anim-video',
  title: 'Animation: render it as a video',
  topic: 'Animation',
  about: 'The desk lamp animation plays, and Render › Animation draws every frame with the path tracer into an .mp4.',
  async setup() {
    installDownload('animation', 'animation-timeline');
    await exec({ cmd: 'new' });
  },
  async steps(h) {
    const { page } = h;
    await h.click(page.getByRole('menuitem', { name: 'File', exact: true }), { hold: 200, after: 200 });
    await page.getByRole('menuitem', { name: /^Plugins/ }).click();
    await page.waitForTimeout(400);
    await page.getByRole('menuitem', { name: /Animation timeline: sample desk lamp/ }).click();
    await page.waitForTimeout(1500);
    await page.locator('button', { hasText: /^\s*Fit\s*$/i }).first().click();
    await page.waitForTimeout(500);
    const tab = page.getByRole('tab', { name: 'Animate' }).or(page.getByRole('button', { name: 'Animate', exact: true })).first();
    await tab.click();
    await page.waitForTimeout(800);
    // a closer look at the lamp
    const canvas = page.locator('canvas').first();
    const b = await canvas.boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.wheel(0, -500);
    await page.waitForTimeout(600);
    await h.caption('A desk lamp with keys: it slides, nods and flickers');
    await page.getByRole('button', { name: 'Play', exact: true }).first().click();
    for (let i = 0; i < 40; i++) await h.shot(100);
    await page.getByRole('button', { name: 'Pause', exact: true }).first().click();
    await h.caption('Render › Animation: every frame, photoreal, into an .mp4');
    await h.click(page.locator('button', { hasText: /^\s*Render\s*$/ }).first(), { hold: 300, after: 700 });
    await h.click(page.locator('[data-testid=render-mode]').getByText('Animation', { exact: true }), { hold: 300, after: 1800 });
    await h.shot(1500);
  },
};
