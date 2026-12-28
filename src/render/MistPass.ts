import * as THREE from 'three/webgpu';

/** What fills the air: drawn into a small picture of its own, laid over the finished scene by Post. */
export interface Mist {
  readonly scene: THREE.Scene;
  /** The same air for a picture that has its own depth (a race's rear-view mirror): hard edges, no second pass. */
  readonly plain?: THREE.Scene;
  /** Asks for `plain` (nothing of it is made before). */
  mirrored?(): void;
  /** Anything in the air now? (If not, nothing is drawn.) */
  live(): boolean;
  /** (Re)builds the material for this depth picture of the scene: the mist fades out where it meets things. */
  attach(depth: THREE.DepthTexture, camera: THREE.PerspectiveCamera): void;
}

const clear = new THREE.Color();

/**
 * Smoke, spray and dust at a part of the screen's resolution. A pack of cars in the rain covers the
 * whole view many layers deep: at full size (and four samples a pixel) that alone would take a modest
 * graphics chip's frame; soft as it is, nobody sees that it is drawn small.
 */
export class MistPass extends THREE.PassNode {
  private blank = false;
  private wide = 0;

  constructor(private mist: Mist, camera: THREE.Camera, scale: number) {
    super(THREE.PassNode.COLOR, mist.scene, camera, { depthBuffer: false, samples: 0 } as never);
    this.setResolutionScale(scale);
  }

  updateBefore(frame: THREE.NodeFrame): undefined {
    const r = (frame as unknown as { renderer: THREE.WebGPURenderer }).renderer, live = this.mist.live();
    // Once more when the air has cleared, to empty the picture (and after a change of size).
    const w = r.domElement.width;
    if (!live && this.blank && w === this.wide) return;
    this.blank = !live;
    this.wide = w;
    const a = r.getClearAlpha();
    r.getClearColor(clear as never);
    r.setClearColor(0x000000, 0);
    super.updateBefore(frame as never);
    r.setClearColor(clear, a);
  }
}
