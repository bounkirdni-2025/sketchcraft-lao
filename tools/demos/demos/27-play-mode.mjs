import { installDownload } from '../lib.mjs';
import { exec } from '../lib.mjs';

// Play mode (core/plugins/play-mode, 0.3.17+): the sample block island, then a walk in first person.
export default {
  name: 'play-mode',
  title: 'Plugins: Play mode',
  topic: 'Plugins',
  about: 'Press Play and walk your model in first person: gravity, jumping, stairs and walls that stop you. Esc puts everything back.',
  async setup() {
    installDownload('play-mode', 'play-mode');
    await exec({ cmd: 'new' });
  },
  async steps(h) {
    const { page } = h;
    const menu = async (label) => {
      await h.click(page.getByRole('menuitem', { name: 'File', exact: true }), { hold: 300, after: 300 });
      await h.click(page.getByRole('menuitem', { name: /^Plugins/ }), { hold: 300, after: 500 });
      await h.click(page.getByRole('menuitem', { name: label }));
    };
    await h.caption('Play mode: the sample builds a little island of cubes');
    await menu(/Play mode: sample block island/);
    await page.waitForTimeout(1800);
    await page.locator('button', { hasText: /^\s*Iso\s*$/i }).first().click();
    await page.locator('button', { hasText: /^\s*Fit\s*$/i }).first().click();
    await page.waitForTimeout(700);
    await h.shot(1400);
    await h.caption('Press Play, then W A S D to walk');
    await menu(/^Play$/);
    await page.waitForTimeout(1500);
    const canvas = page.locator('canvas').first();
    const b = await canvas.boundingBox();
    const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
    const hold = async (code, n, ms = 100) => {
      await page.keyboard.down(code);
      for (let i = 0; i < n; i++) await h.shot(ms);
      await page.keyboard.up(code);
    };
    const look = async (dx, n, dy = 0) => {
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      for (let i = 1; i <= n; i++) {
        await page.mouse.move(cx + (dx * i) / n, cy + (dy * i) / n);
        await h.shot(90);
      }
      await page.mouse.up();
    };
    await h.shot(1500);
    await hold('KeyW', 5);
    await h.caption('Drag to look around');
    await look(-140, 8);
    await hold('KeyW', 4);
    await h.caption('Space to jump, Shift to run');
    await look(-220, 6);
    await page.keyboard.down('ShiftLeft');
    await page.keyboard.down('KeyW');
    for (let i = 0; i < 3; i++) await h.shot(100);
    await page.keyboard.press('Space');
    for (let i = 0; i < 8; i++) await h.shot(100);
    await page.keyboard.up('KeyW');
    await page.keyboard.up('ShiftLeft');
        await h.caption('F to fly up and look down');
    await page.keyboard.press('KeyF');
    await hold('Space', 6);
    await look(0, 10, 520);
    await hold('KeyS', 6);
    await h.shot(1200);
    await h.caption('Esc: the view and the model, as they were');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(800);
    await h.shot(1500);
  },
};
