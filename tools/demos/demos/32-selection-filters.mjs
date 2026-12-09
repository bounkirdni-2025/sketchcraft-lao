import { installDownload, exec } from '../lib.mjs';
import { kit } from '../plugindemo.mjs';
export default {
  name: 'selection-filters', title: 'Plugins: Selection filters', topic: 'Plugins',
  plugin: 'selection-filters', // its picture in the plugin library (capture.mjs --stills)
  about: 'Selection filters: keep only edges, faces, a tag or a material, invert, and select by size.',
  async setup() { installDownload('selection-filters', 'selection-filters'); await exec({ cmd: 'new' }); },
  async steps(h) {
    const k = kit(h);
    await k.menu(/Selection filters: sample/);
    await h.page.waitForTimeout(1500);
    await k.iso();
    await h.caption('Select everything…');
    await k.selectAll();
    await h.shot(1500);
    await h.caption('…then Keep only faces');
    await k.menu(/^Keep only faces/);
    await h.page.waitForTimeout(700);
    await h.shot(1800);
    await h.caption('Keep only edges');
    await k.selectAll();
    await k.menu(/^Keep only edges/);
    await h.page.waitForTimeout(700);
    await h.shot(1800);
    await h.caption('Invert the selection');
    await k.menu(/^Invert the selection/);
    await h.page.waitForTimeout(700);
    await h.shot(2000);
  },
};
