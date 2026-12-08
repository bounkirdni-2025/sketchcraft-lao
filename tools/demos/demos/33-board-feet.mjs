import path from 'node:path';
import { installDownload, exec } from '../lib.mjs';
import { kit, installFrom } from '../plugindemo.mjs';
const SITE = process.env.SKETCHCRAFT_SITE ?? path.resolve('../trysketchcraft');
export default {
  name: 'board-feet', title: 'Plugins: Board feet', topic: 'Plugins',
  about: 'Board feet: a line per board with its size and board feet, and the total, to copy or save as CSV.',
  async setup() { installDownload('shelves', 'shelf-unit'); installFrom(path.join(SITE, 'plugins/board-feet'), 'board-feet'); await exec({ cmd: 'new' }); },
  async steps(h) {
    const k = kit(h);
    await h.caption('A shelf unit to measure');
    await k.menu(/^Shelf unit…/);
    await k.form().waitFor();
    await k.press('Build', 1500);
    await k.iso();
    await h.shot(1200);
    await h.caption('Board feet…: a line per board, and the total');
    await k.menu(/^Board feet…/);
    await h.page.waitForTimeout(1500);
    await h.shot(3500);
  },
};
