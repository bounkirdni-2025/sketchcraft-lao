import { installDownload, exec } from '../lib.mjs';
import { kit } from '../plugindemo.mjs';
export default {
  name: 'unfold-to-flat', title: 'Plugins: Unfold to flat', topic: 'Plugins',
  plugin: 'unfold-to-flat', // its picture in the plugin library (capture.mjs --stills)
  about: 'Unfold to flat: lay a shape flat as a net with dashed folds and glue tabs, for papercraft, patterns and sheet metal.',
  async setup() { installDownload('unfold-to-flat', 'unfold-to-flat'); await exec({ cmd: 'new' }); },
  async steps(h) {
    const k = kit(h);
    await h.caption('The sample: a hip roof');
    await k.menu(/Unfold to flat: sample/);
    await h.page.waitForTimeout(1500);
    await k.iso();
    await h.shot(1500);
    await h.caption('Select it, then Unfold to flat…');
    await k.selectAll();
    await k.menu(/^Unfold to flat…/);
    await k.form().waitFor();
    await h.shot(1800);
    await k.press('Unfold', 1500);
    await h.page.keyboard.press('Escape');
    await k.iso();
    await h.caption('A flat net beside it: dashed folds, glue tabs, the model unchanged');
    await h.shot(3200);
  },
};
