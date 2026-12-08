import { installDownload } from '../lib.mjs';
import { exec } from '../lib.mjs';

// The Animation timeline plugin (core/plugins/animation, 0.3.17+): its sample desk lamp, the Animate tab with the time
// slider and Channel Box, scrubbing, playing, and the Dope Sheet and Graph Editor windows.
export default {
  name: 'animate',
  title: 'Animation: the Animate tab',
  topic: 'Animation',
  about: 'Keyframes on groups and components: the Animate tab with a time slider and Channel Box, scrubbing and playing, and the Dope Sheet and Graph Editor.',
  async setup() {
    installDownload('animation', 'animation-timeline');
    await exec({ cmd: 'new' });
  },
  async steps(h) {
    const { page } = h;
    const menu = async (top, label) => {
      await h.click(page.getByRole('menuitem', { name: top, exact: true }), { hold: 300, after: 300 });
      if (top === 'File') await h.click(page.getByRole('menuitem', { name: /^Plugins/ }), { hold: 300, after: 500 });
      await h.click(page.getByRole('menuitem', { name: label }));
    };
    await h.caption('The sample: a desk lamp, already keyed');
    await menu('File', /Animation timeline: sample desk lamp/);
    await page.waitForTimeout(1500);
    await page.locator('button', { hasText: /^\s*Fit\s*$/i }).first().click();
    await page.waitForTimeout(600);
    await h.caption('The Animate tab: a time slider and the Channel Box');
    const tab = page.getByRole('tab', { name: 'Animate' }).or(page.getByRole('button', { name: 'Animate', exact: true })).first();
    await h.click(tab, { after: 1200 });
    const canvas = page.locator('canvas').first();
    const b = await canvas.boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height * 0.45);
    await page.mouse.wheel(0, -350);
    await page.waitForTimeout(500);
    await h.caption('Pick the lamp head: its keyed channels turn red');
    await h.click(page.getByRole('tab', { name: 'Outliner' }), { hold: 300, after: 400 });
    await h.click(page.locator('text="Lamp head" >> visible=true').first(), { hold: 300, after: 400 });
    await h.click(page.getByRole('tab', { name: 'Channel Box' }), { hold: 300, after: 1500 });
    await h.caption('Press Play: the lamp slides, nods and flickers');
    await h.click(page.getByRole('button', { name: 'Play', exact: true }).first(), { hold: 300, after: 100 });
    for (let i = 0; i < 28; i++) await h.shot(110);
    await h.click(page.getByRole('button', { name: 'Pause', exact: true }).first(), { hold: 200, after: 600 });
    await h.caption('Window › Dope Sheet: every key, ready to drag');
    await menu('Window', /^Dope Sheet/);
    await page.waitForTimeout(800);
    await h.shot(2200);
    await h.caption('Window › Graph Editor: the curve between the keys');
    await menu('Window', /^Graph Editor/);
    await page.waitForTimeout(800);
    await h.shot(2400);
  },
};
