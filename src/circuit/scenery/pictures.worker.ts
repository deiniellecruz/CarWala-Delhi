/// <reference lib="webworker" />
/** Paints the scenery's pictures (paint.ts) and unpacks the crowd's away from the game's own thread. */
import { fontsReady, painter } from './paint';
import { unpackSheet } from './unpack';

const scope = self as unknown as DedicatedWorkerGlobalScope;
export type Ask = { fonts: [string, string, string][]; sheet: string };
export type Answer = { tiles: Uint8Array } | { sheet: Uint8Array | null };
const say = (m: Answer, b: Uint8Array | null) => scope.postMessage(m, b ? [b.buffer] : []);

scope.onmessage = async (e: MessageEvent<Ask>) => {
  const sheet = unpackSheet(e.data.sheet, () => new OffscreenCanvas(1, 1)).then((px) => say({ sheet: px }, px), (err) => { console.warn(err); say({ sheet: null }, null); });
  for (const [family, url, weight] of e.data.fonts) scope.fonts.add(new FontFace(family, `url(${url})`, { weight }));
  await fontsReady(scope.fonts);
  const p = painter(new OffscreenCanvas(1, 1));
  for (;;) {
    const r = p.next();
    if (r.done) { say({ tiles: r.value }, r.value); break; }
  }
  await sheet;
};
