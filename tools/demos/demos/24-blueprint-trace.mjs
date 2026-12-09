import { installDownload, pageScene } from '../lib.mjs';
import { blank } from '../setups.mjs';

// Blueprint trace (a download: core/plugins/blueprint-trace, which needs SketchCraft 0.3.17 or later). Picks the sample
// plan it ships, sets the scale from the plan's top dimension (9.76 m), shows what was found, builds the rooms and
// takes it all back with one Undo.
export default {
  name: 'blueprint-trace',
  plugin: 'blueprint-trace', // its picture in the plugin library (capture.mjs --stills)
  title: 'Plugins: blueprint trace',
  topic: 'Plugins',
  about: 'Blueprint trace turns a floor-plan picture into a model: set the scale with two clicks, see the walls, doors, windows and stairs it found, then build the rooms and check them. One Undo.',
  async setup() {
    installDownload('blueprint-trace', 'blueprint-trace');
    await blank();
  },
  async steps(h) {
    const { page } = h;
    const menu = async (label) => {
      await h.click(page.getByRole('menuitem', { name: 'File', exact: true }), { hold: 300, after: 300 });
      await h.click(page.getByRole('menuitem', { name: /^Plugins/ }), { hold: 300, after: 500 });
      await h.click(page.getByRole('menuitem', { name: label }));
    };
    const form = page.locator('.plugin-form');
    const names = async () => (await pageScene(page)).groups.map((g) => g.name);

    await h.caption('Blueprint trace: File › Plugins. Pick a floor-plan picture, or the sample');
    await menu(/Blueprint trace…/);
    await page.waitForSelector('input.plugin-file');
    await h.click(page.getByTestId('plugin-sample'), { after: 600 });
    await h.shot(1200);
    await h.click(form.locator('button[type=submit]'), { after: 300 });
    for (let i = 0; i < 100 && !(await names()).includes('Blueprint image (setup)'); i++) await page.waitForTimeout(150);

    // look straight down at the plan on the ground (12 m across its longer side: 1100 px, 12 / 1100 m a pixel)
    const k = 12 / 1100;
    await page.evaluate(() => {
      const T = window.__sketchcraftView.current;
      T.controls.target.set(6, 5.45, 0);
      T.camera.position.set(6, 5.44, 17);
      T.camera.up.set(0, 1, 0);
      T.controls.update();
    });
    await page.waitForTimeout(600);
    await h.caption('The plan lies on the ground. Click both ends of a length you know: the top dimension, 9.76 m');
    const [x1, y1] = await h.at([160 * k, (1000 - 100) * k, 0]);
    const [x2, y2] = await h.at([940 * k, (1000 - 100) * k, 0]);
    await h.clickAt(x1, y1, { hold: 500, after: 500 });
    await h.clickAt(x2, y2, { hold: 500, after: 700 });
    await form.waitFor();
    await form.locator('label.plugin-field input').fill('9.76m');
    await h.shot(1200);
    await h.click(form.locator('button[type=submit]'), { after: 300 });

    await form.locator('.plugin-text', { hasText: /Found/ }).waitFor({ timeout: 20000 });
    await h.caption('What it found, drawn over the plan, before anything is built');
    await h.shot(3200);
    await h.click(form.getByRole('button', { name: 'Build' }), { hold: 400, after: 300 });
    await page.locator('.sheet-backdrop').getByText(/rooms? built/).waitFor({ timeout: 30000 });
    await h.caption('Built, then checked: every room closed in, every room reachable');
    await h.shot(3000);
    await page.locator('.sheet-backdrop').getByRole('button', { name: 'Close' }).click();
    await page.evaluate(() => {
      const T = window.__sketchcraftView.current;
      T.controls.target.set(6, 4.5, 0);
      T.camera.position.set(14, -6, 12);
      T.controls.update();
    });
    await page.waitForTimeout(700);
    await h.caption('Walls, doors and windows, in rooms. The picture stays underneath');
    await h.shot(2600);

    await h.caption('One Undo takes the build back');
    await page.keyboard.press('ControlOrMeta+z');
    await page.waitForTimeout(700);
    await h.shot(1500);
  },
};
