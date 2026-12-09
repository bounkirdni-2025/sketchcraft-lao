import { installDownload, exec } from '../lib.mjs';
import { kit } from '../plugindemo.mjs';
export default {
  name: 'edges-to-tubes', title: 'Plugins: Edges to tubes', topic: 'Plugins',
  plugin: 'edges-to-tubes', // its picture in the plugin library (capture.mjs --stills)
  about: 'Edges to tubes: solid round or square tubes along edges, arcs and curves, for rails, pipes and wires.',
  async setup() { installDownload('edges-to-tubes', 'edges-to-tubes'); await exec({ cmd: 'new' }); },
  async steps(h) {
    const k = kit(h);
    await h.caption('The sample: a corner run, an arc and a stair rail path');
    await k.menu(/Edges to tubes: sample rail/);
    await h.page.waitForTimeout(1500);
    await k.iso();
    await h.shot(1500);
    await h.caption('Select the edges, then Edges to tubes…');
    await k.selectAll();
    await h.shot(800);
    await k.menu(/^Edges to tubes…/);
    await k.form().waitFor();
    const dia = k.form().locator('label.plugin-field').filter({ has: h.page.locator('span', { hasText: /^Diameter$/ }) }).locator('input');
    await dia.fill('120 mm');
    await h.shot(1800);
    await k.press('Make tubes', 1500);
    await h.page.keyboard.press('Escape');
    await h.page.locator('canvas').first().click({ position: { x: 20, y: 300 } });
    await k.iso();
    const b = await h.page.locator('canvas').first().boundingBox();
    await h.page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await h.page.mouse.wheel(0, -450);
    await h.page.waitForTimeout(500);
    await h.caption('Solid tubes, mitred at the corners: one Undo');
    await h.shot(3000);
  },
};
