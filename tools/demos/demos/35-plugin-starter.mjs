import path from 'node:path';
import { exec } from '../lib.mjs';
import { kit, installFrom } from '../plugindemo.mjs';
const SITE = process.env.SKETCHCRAFT_SITE ?? path.resolve('../trysketchcraft');
export default {
  name: 'plugin-starter', title: 'Plugins: Plugin starter', topic: 'Plugins',
  about: 'The plugin starter: a form, a box built from the answers, a result window and a click tool, every part commented.',
  async setup() { installFrom(path.join(SITE, 'plugins/plugin-starter'), 'plugin-starter'); await exec({ cmd: 'new' }); },
  async steps(h) {
    const k = kit(h);
    const { page } = h;
    await page.locator('button', { hasText: /^\s*Iso\s*$/i }).first().click();
    await h.caption('A form: the plugin asks, you answer');
    await k.menu(/^Starter: a box…/);
    await k.form().waitFor();
    await h.shot(1800);
    await h.click(k.form().getByRole('button').last(), { hold: 400, after: 1000 });
    await k.iso();
    await h.caption('The box it builds from your answers, as a group');
    await h.shot(1500);
    await h.caption('A tool: click to place a post');
    await k.menu(/^Starter: posts where you click/);
    for (const p of [[2.5, 0, 0], [2.5, 1.5, 0], [-1.5, 2, 0]]) {
      const [x, y] = await h.at(p);
      await h.clickAt(x, y, { hold: 300, after: 600 });
    }
    await page.keyboard.press('Escape');
    await h.caption('A result window: what is picked');
    await k.selectAll();
    await k.menu(/^Starter: count what's picked/);
    await page.waitForTimeout(1000);
    await h.shot(2500);
  },
};
