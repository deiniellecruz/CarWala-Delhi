import { getFile } from '../../util/files.ts';
/** Unpacks public/circuits/crowd.webp into RGBA bytes, each colour multiplied by how solid it is (as light, not as stored). For the worker, or the page where that can't. */
export async function unpackSheet(url: string, canvas: () => HTMLCanvasElement | OffscreenCanvas): Promise<Uint8Array> {
  const r = await getFile(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  const img = await createImageBitmap(await r.blob()), w = img.width, h = img.height / 2, c = canvas();
  c.width = w;
  c.height = h * 2;
  const g = c.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
  g.drawImage(img, 0, 0);
  img.close();
  const px = g.getImageData(0, 0, w, h * 2).data, out = new Uint8Array(w * h * 4), light = new Float32Array(256), stored = new Uint8Array(4097);
  for (let i = 0; i < 256; i++) light[i] = i < 11 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4;
  for (let i = 0; i <= 4096; i++) { const l = i / 4096; stored[i] = Math.round(255 * (l < 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055)); }
  for (let i = 0, a = w * h * 4; i < out.length; i += 4, a += 4) {
    // (The packing leaves a trace of grey where there is nothing.)
    const s = px[a] < 6 ? 0 : px[a] / 255;
    for (let k = 0; k < 3; k++) out[i + k] = stored[Math.round(light[px[i + k]] * s * 4096)];
    out[i + 3] = s * 255;
  }
  return out;
}
