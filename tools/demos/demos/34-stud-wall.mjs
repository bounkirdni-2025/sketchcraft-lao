import { installDownload, exec } from '../lib.mjs';
import { kit } from '../plugindemo.mjs';
export default {
  name: 'stud-wall', title: 'Plugins: Stud wall', topic: 'Plugins',
  plugin: 'stud-wall', // its picture in the plugin library (capture.mjs --stills)
  about: 'Stud wall: click along the floor and it frames the walls with plates and studs at the spacing you pick.',
  async setup() { installDownload('framing', 'stud-wall'); await exec({ cmd: 'new' }); },
  async steps(h) {
    const k = kit(h);
    const { page } = h;
    await page.locator('button', { hasText: /^\s*Iso\s*$/i }).first().click();
    await h.caption('Stud wall: height, spacing and lumber');
    await k.menu(/^Stud wall/);
    await k.form().waitFor();
    await h.shot(1500);
    await k.press('Draw walls', 800);
    await h.caption('Click along the floor: each click frames a wall');
    const pts = [[0, 0, 0], [4, 0, 0], [4, 3, 0], [0, 3, 0]];
    for (const p of pts) {
      const [x, y] = await h.at(p);
      await h.clickAt(x, y, { hold: 300, after: 700 });
    }
    await page.keyboard.press('Escape');
    await k.iso();
    await h.caption('Plates and studs at 16 inches on center');
    await h.shot(3000);
  },
};
