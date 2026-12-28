import * as THREE from 'three/webgpu';

/**
 * One picture of the game's own people and trees: 16 people in 10 poses, and 4 trees. The crowd and the trees round the
 * circuit are flat cards that show pieces of it, two triangles each. It never changes, so it was taken once (bake.ts)
 * and comes as public/circuits/crowd.webp: the colours above, how solid each spot is (grey) below.
 */
export const LOOKS = 16, POSES = 10, CW = 64, CH = 112, TREES = 4, TH = 320;
/** A person's card, m. */
export const CARD_W = 1.2, CARD_H = 2.1;
/** A tree's card, m (it stands on the lower edge). */
export const TREE_W = 8.96, TREE_H = 11.2;
export const POSE = { sit: 0, clap: 1, film: 2, stand: 3, waveA: 4, waveB: 5, cheerA: 6, cheerB: 7, umbrella: 8, poncho: 9 } as const;
export const SHEET_W = LOOKS * CW, SHEET_H = POSES * CH + TH;

/** The picture as a texture, its first row on top. Colours are already multiplied by how solid they are, as crowd.ts expects. */
export function sheetTexture(px: Uint8Array): THREE.DataTexture {
  const t = new THREE.DataTexture(px as Uint8Array<ArrayBuffer>, SHEET_W, SHEET_H);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 2;
  t.needsUpdate = true;
  return t;
}
