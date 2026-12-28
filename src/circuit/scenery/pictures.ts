import * as THREE from 'three/webgpu';
import { fontsReady, painter } from './paint';
import type { Answer, Ask } from './pictures.worker';
import { sheetTexture } from './sheet';
import { bringTiles } from './tiles';
import { unpackSheet } from './unpack';

const at = (path: string) => new URL(path, location.href).href;
const SHEET = '/circuits/crowd.webp';

/** Brings the scenery's pictures: the tiles for everything built (tiles.ts) and the people and trees, null if they can't be had. */
export async function bringPictures(rest: () => Promise<void> | void): Promise<THREE.DataTexture | null> {
  let px: Uint8Array | null | undefined, all: Uint8Array | undefined;
  if (typeof OffscreenCanvas !== 'undefined') {
    let worker: Worker | null = null;
    try {
      worker = new Worker(new URL('./pictures.worker.ts', import.meta.url), { type: 'module' });
      const w = worker;
      await new Promise<void>((ok, no) => {
        w.onerror = (e) => no(new Error(e.message || 'pictures worker'));
        w.onmessage = (e: MessageEvent<Answer>) => {
          if ('tiles' in e.data) all = e.data.tiles;
          else px = e.data.sheet;
          if (all && px !== undefined) ok();
        };
        w.postMessage({ sheet: at(SHEET), fonts: [['Barlow Condensed', at('/fonts/BarlowCondensed-ExtraBold.woff'), '800 900'], ['Noto Sans Devanagari Sign', at('/fonts/NotoSansDevanagari-Black-sign.woff'), '400 900']] } satisfies Ask);
      });
    } catch (e) {
      console.warn('the circuit paints its pictures on the page', e);
    } finally {
      worker?.terminate();
    }
  }
  // (Browsers that can't paint in a worker.)
  if (!all) {
    await fontsReady(document.fonts);
    const p = painter(document.createElement('canvas'));
    for (;;) {
      const r = p.next();
      if (r.done) { all = r.value; break; }
      await rest();
    }
  }
  if (px === undefined) px = await unpackSheet(at(SHEET), () => document.createElement('canvas')).catch((e) => (console.warn('no crowd at the circuit', e), null));
  bringTiles(all);
  return px ? sheetTexture(px) : null;
}
