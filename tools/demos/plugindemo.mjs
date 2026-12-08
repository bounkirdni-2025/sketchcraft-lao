// Shared steps for the plugin gallery demos: open File › Plugins › <label>, fill a form, frame the model.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const pluginsDir = () => path.join(path.dirname(process.env.SKETCHCRAFT_DOC ?? path.join(os.homedir(), 'Documents/SketchCraft/live.sketchcraft')), 'Plugins');
/** a plugin from another folder (e.g. the website's board-feet), installed under its id */
export function installFrom(dir, id) {
  fs.cpSync(dir, path.join(pluginsDir(), id), { recursive: true });
}
export function kit(h) {
  const { page } = h;
  return {
    async menu(label) {
      await h.click(page.getByRole('menuitem', { name: 'File', exact: true }), { hold: 300, after: 300 });
      await h.click(page.getByRole('menuitem', { name: /^Plugins/ }), { hold: 300, after: 500 });
      await h.click(page.getByRole('menuitem', { name: label }));
    },
    async iso() {
      await page.locator('button', { hasText: /^\s*Iso\s*$/i }).first().click();
      await page.locator('button', { hasText: /^\s*Fit\s*$/i }).first().click();
      await page.waitForTimeout(700);
    },
    form: () => page.locator('.plugin-form'),
    async press(name, after = 1200) {
      await h.click(page.locator('.plugin-form').getByRole('button', { name, exact: true }), { hold: 400, after });
    },
    /** drag a selection box over the whole view, left to right */
    async selectAll() {
      await page.keyboard.press('Space');
      const b = await page.locator('canvas').first().boundingBox();
      const from = [b.x + 30, b.y + 50], to = [b.x + b.width - 30, b.y + b.height - 30];
      await page.mouse.move(...from);
      await page.mouse.down();
      for (let i = 1; i <= 6; i++) {
        await page.mouse.move(from[0] + ((to[0] - from[0]) * i) / 6, from[1] + ((to[1] - from[1]) * i) / 6);
        await h.shot(80);
      }
      await page.mouse.up();
      await page.waitForTimeout(500);
    },
  };
}
