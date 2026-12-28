import * as THREE from 'three/webgpu';
import { COUNT, painter, SIZE } from './paint';

export * from './paint';

let made: { array: THREE.DataArrayTexture } | null = null;
/** Circuits that use it: one that was left while still loading may be taken down after the next has begun. */
let users = 0;
/** The stack (painted here and now if nobody has brought it). */
export function tiles() {
  if (made) return made;
  const p = painter(document.createElement('canvas'));
  for (;;) {
    const r = p.next();
    if (r.done) return bringTiles(r.value);
  }
}
/** The stack from its bytes (see `painter`). */
export function bringTiles(all: Uint8Array) {
  if (made) return made;
  const t = new THREE.DataArrayTexture(all as Uint8Array<ArrayBuffer>, SIZE, SIZE, COUNT);
  t.format = THREE.RGBAFormat;
  t.type = THREE.UnsignedByteType;
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return (made = { array: t });
}
/** The stack for one circuit, which gives it back with `dropTiles`. */
export function holdTiles() {
  users++;
  return tiles();
}
/** Gives the pictures back; with the last circuit they go (the next visit paints them again). */
export function dropTiles() {
  if (--users > 0) return;
  users = 0;
  made?.array.dispose();
  made = null;
}
