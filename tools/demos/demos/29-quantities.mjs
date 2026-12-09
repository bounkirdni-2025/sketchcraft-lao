import { installDownload, exec } from '../lib.mjs';
import { kit } from '../plugindemo.mjs';
export default {
  name: 'quantities', title: 'Plugins: Quantities', topic: 'Plugins',
  plugin: 'quantities', // its picture in the plugin library (capture.mjs --stills)
  about: 'Quantities: counts, areas, volumes, lengths and costs by tag, material or component, as a table or a CSV.',
  async setup() { installDownload('quantities', 'quantities'); await exec({ cmd: 'new' }); },
  async steps(h) {
    const k = kit(h);
    await h.caption('Quantities: sample room');
    await k.menu(/Quantities: sample room/);
    await h.page.waitForTimeout(1800);
    await k.iso();
    await h.shot(1500);
    await h.caption('Quantities: report… grouped by tag');
    await k.menu(/Quantities: report…/);
    await k.form().waitFor();
    await h.shot(1500);
    await k.press('Report', 1000);
    await h.caption('A unit price per row, for a total');
    const price = k.form().locator('input').first();
    await price.fill('45');
    await k.form().locator('input').nth(1).fill('120');
    await h.shot(1500);
    await k.press('Report', 1500);
    await h.caption('Count, area, volume, length and cost per row');
    await h.shot(3500);
  },
};
