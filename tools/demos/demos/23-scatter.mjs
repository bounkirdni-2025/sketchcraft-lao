import { installDownload, pageScene } from '../lib.mjs';
import { blank } from '../setups.mjs';

// Scatter (a download: core/plugins/scatter, which needs SketchCraft 0.3.17 or later). Its sample command draws a hill
// from contours, a tree and a painted path; this selects the tree and the hill, keeps out the path, shows the count and
// builds the scatter.
export default {
  name: 'scatter',
  title: 'Plugins: scatter',
  topic: 'Plugins',
  about: 'Scatter sprinkles trees, rocks or grass over faces or terrain: a count or a density, a seed, a spacing, random sizes and turns, and faces to keep out. One group, one Undo.',
  async setup() {
    installDownload('scatter', 'scatter');
    await blank();
  },
  async steps(h) {
    const { page } = h;
    const fit = async () => {
      await page.locator('button', { hasText: /^\s*Fit\s*$/i }).first().click();
      await page.waitForTimeout(700);
    };
    const menu = async (label) => {
      await h.click(page.getByRole('menuitem', { name: 'File', exact: true }), { hold: 300, after: 300 });
      await h.click(page.getByRole('menuitem', { name: /^Plugins/ }), { hold: 300, after: 500 });
      await h.click(page.getByRole('menuitem', { name: label }));
    };

    await h.caption('Scatter: File › Plugins. The sample draws a hill, a tree and a path');
    await menu(/Scatter: sample hill/);
    await page.waitForTimeout(1500);
    await page.locator('button', { hasText: /^\s*Iso\s*$/i }).first().click();
    await fit();
    await h.shot(1200);

    await h.caption('Select the tree, then add the hill with Shift');
    await page.keyboard.press('Space');
    const s = await pageScene(page);
    const t = s.instances[0].transform;
    const [px, py] = await h.at([t[12] + 0.3, t[13] + 0.3, 1.5]);
    await h.clickAt(px, py, { hold: 500, after: 700 });
    const [hx, hy] = await h.at([0, 8, 0.9]);
    await page.keyboard.down('Shift');
    await h.clickAt(hx, hy, { hold: 500, after: 800 });
    await page.keyboard.up('Shift');

    await h.caption('File › Plugins › Scatter…');
    await menu(/^Scatter…/);
    const form = page.locator('.plugin-form');
    await form.waitFor();
    const field = (label) => form.locator('label.plugin-field').filter({ has: page.locator('span', { hasText: new RegExp(`^${label}$`) }) });
    await h.caption('How many, a seed, and how close they may stand');
    await field('Number').locator('input').fill('120');
    await field('Minimum spacing').locator('input').fill('1.5 m');
    await h.shot(1500);
    await h.caption('Keep out the painted path');
    const mat = await field('Keep out: material').locator('option').allInnerTexts();
    if (mat[1]) await field('Keep out: material').locator('select').selectOption(mat[1]);
    await h.shot(1500);
    await h.click(form.getByRole('button', { name: 'Next' }), { hold: 400, after: 300 });
    await form.locator('.plugin-text', { hasText: /cop(y|ies)/ }).waitFor();
    await h.caption('The count, before anything is built');
    await h.shot(2000);
    await h.click(form.getByRole('button', { name: 'Build' }), { hold: 400, after: 300 });
    await page.waitForTimeout(1800);
    await h.caption('Trees across the hill, none on the path: one group');
    await fit();
    await h.shot(2600);

    await h.caption('One Undo takes them all away');
    await page.keyboard.press('ControlOrMeta+z');
    await page.waitForTimeout(700);
    await h.shot(1500);
  },
};
