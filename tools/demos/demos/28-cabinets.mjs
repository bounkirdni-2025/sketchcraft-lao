import { installDownload, exec } from '../lib.mjs';
import { kit } from '../plugindemo.mjs';
export default {
  name: 'cabinets', title: 'Plugins: Cabinets', topic: 'Plugins',
  plugin: 'cabinets', // its picture in the plugin library (capture.mjs --stills)
  about: 'Cabinet builder: a kitchen run of base and wall cabinets with doors, drawers, a sink base and a countertop, every board a named part.',
  async setup() { installDownload('cabinets', 'cabinets'); await exec({ cmd: 'new' }); },
  async steps(h) {
    const k = kit(h);
    await h.caption('Cabinet builder: sample kitchen');
    await k.menu(/Cabinet builder: sample kitchen/);
    await h.page.waitForTimeout(2000);
    await k.iso();
    await h.caption('Base and wall cabinets, a sink base, drawers and a countertop');
    await h.shot(2500);
    await h.caption('New run…: kind, length, widths and fronts');
    await k.menu(/Cabinet builder: new run…/);
    await k.form().waitFor();
    await h.shot(2500);
    await h.page.keyboard.press('Escape');
    await h.caption('Every board is its own named part, ready for the Cut list');
    await h.shot(1800);
  },
};
