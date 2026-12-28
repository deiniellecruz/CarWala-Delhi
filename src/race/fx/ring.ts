import * as THREE from 'three/webgpu';

/**
 * A ring of things that live entirely on the graphics chip: the processor writes down once how each
 * starts, and sends only the new ones. The oldest makes way for the newest.
 */
export class Ring {
  readonly data: Float32Array;
  readonly geo = new THREE.InstancedBufferGeometry();
  readonly buf: THREE.InstancedInterleavedBuffer;
  /** Time on the effects' own clock until which something is alive. */
  until = 0;
  private next: number;
  private from = -1;
  private count = 0;
  private pinned = false;

  /** `per`: floats each (a multiple of 4: attributes a0, a1 … of four); `fixed`: slots at the start that are rewritten at will (see pin). */
  constructor(readonly cap: number, readonly per: number, base: THREE.BufferGeometry, private fixed = 0, bornAt = 3) {
    this.data = new Float32Array(cap * per);
    this.next = fixed;
    for (let i = 0; i < cap; i++) this.data[i * per + bornAt] = -999;
    this.buf = new THREE.InstancedInterleavedBuffer(this.data, per).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedInterleavedBuffer;
    this.geo.index = base.index;
    for (const k of Object.keys(base.attributes)) this.geo.setAttribute(k, base.attributes[k]);
    for (let i = 0; i < per / 4; i++) this.geo.setAttribute(`a${i}`, new THREE.InterleavedBufferAttribute(this.buf, 4, i * 4));
    this.geo.instanceCount = cap;
  }

  /** Offset of the slot to fill in. */
  take(until: number) {
    const i = this.next;
    this.next = i + 1 >= this.cap ? this.fixed : i + 1;
    if (this.from < 0) this.from = i;
    this.count = Math.min(this.cap - this.fixed, this.count + 1);
    if (until > this.until) this.until = until;
    return i * this.per;
  }

  /** Offset of a fixed slot, to write again whenever wanted. */
  pin(i: number) {
    this.pinned = true;
    return i * this.per;
  }

  flush() {
    if (!this.count && !this.pinned) return;
    const b = this.buf, p = this.per;
    b.clearUpdateRanges();
    if (this.pinned) b.addUpdateRange(0, this.fixed * p);
    if (this.count) {
      const first = Math.min(this.count, this.cap - this.from);
      b.addUpdateRange(this.from * p, first * p);
      if (this.count > first) b.addUpdateRange(this.fixed * p, (this.count - first) * p);
    }
    b.needsUpdate = true;
    this.from = -1;
    this.count = 0;
    this.pinned = false;
  }

  dispose() {
    this.geo.dispose();
  }
}
