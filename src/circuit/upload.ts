import type * as THREE from 'three/webgpu';

/**
 * Sends textures to the graphics memory before anything needs them, one after another with room for a frame in between; a
 * stack a few layers at a time (the scenery's 20 MB in one go held the picture up for a third of a second on WebGL2).
 */
export async function upload(renderer: THREE.WebGPURenderer, textures: (THREE.Texture | null)[], rest: () => Promise<void> | void, layers = 3) {
  for (const t of textures) {
    if (!t) continue;
    const stack = t as THREE.DataArrayTexture, n = stack.isDataArrayTexture ? stack.image.depth : 1;
    for (let i = 0; i < n; i += layers) {
      if (n > 1) {
        for (let k = i; k < Math.min(n, i + layers); k++) stack.addLayerUpdate(k);
        // (The smaller sizes are made once, when all of it is there.)
        (stack as unknown as { mipmapsAutoUpdate: boolean }).mipmapsAutoUpdate = i + layers >= n;
        stack.needsUpdate = true;
      }
      renderer.initTexture(t);
      await rest();
    }
  }
}
