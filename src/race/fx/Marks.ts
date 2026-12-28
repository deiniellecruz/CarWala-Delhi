import * as THREE from 'three/webgpu';
import { attribute, float, mix, sin, smoothstep, vec3 } from 'three/tsl';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Quads kept: about 9 km of single marks, a whole race's worth of lock-ups and slides. */
const SEGS = 12000, F = 6, STEP = 0.55, STRIPS = 40;

/** Rubber (and earth) left on the circuit by every car, there until the race is over. One draw. */
export class Marks {
  readonly mesh: THREE.Mesh;
  private geo = new THREE.BufferGeometry();
  private data = new Float32Array(SEGS * 4 * F);
  private buf: THREE.InterleavedBuffer;
  private head = 0;
  private used = 0;
  private from = -1;
  private count = 0;
  private live = new Uint8Array(STRIPS);
  private last = new Float32Array(STRIPS * 3);
  private edge = new Float32Array(STRIPS * 6);
  private dark = new Float32Array(STRIPS);

  constructor() {
    this.buf = new THREE.InterleavedBuffer(this.data, F).setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('position', new THREE.InterleavedBufferAttribute(this.buf, 3, 0));
    this.geo.setAttribute('skid', new THREE.InterleavedBufferAttribute(this.buf, 3, 3));
    const idx = new Uint32Array(SEGS * 6);
    for (let i = 0; i < SEGS; i++) idx.set([i * 4, i * 4 + 2, i * 4 + 1, i * 4 + 1, i * 4 + 2, i * 4 + 3], i * 6);
    this.geo.setIndex(new THREE.BufferAttribute(idx, 1));
    this.geo.setDrawRange(0, 0);
    // As the city's marks: darkens what it lies on by a share.
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.MultiplyBlending, premultipliedAlpha: true, fog: false });
    m.polygonOffset = true;
    m.polygonOffsetFactor = m.polygonOffsetUnits = -3;
    const sk: any = attribute('skid', 'vec3'), edge = smoothstep(0, 0.2, sk.x).mul(smoothstep(1, 0.8, sk.x));
    m.colorNode = mix(vec3(0.2, 0.2, 0.21), vec3(0.42, 0.35, 0.27), sk.z);
    m.opacityNode = sk.y.mul(edge).mul(float(0.85).add(sin(sk.x.mul(31)).mul(0.15))).mul(0.62).clamp(0, 0.8);
    this.mesh = new THREE.Mesh(this.geo, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.mesh.name = 'race-marks';
  }

  lift(i: number) {
    this.live[i] = 0;
  }

  /** Strip `i` (car × 4 + wheel) goes on to the contact point: `k` how dark, `half` its half width, `earth` 0..1. */
  lay(i: number, x: number, y: number, z: number, k: number, half: number, earth: number) {
    const L = this.last, E = this.edge, o = i * 3, e = i * 6;
    const dx = x - L[o], dz = z - L[o + 2], dy = y - L[o + 1], d = Math.hypot(dx, dz);
    if (!this.live[i] || d > 6 || Math.abs(dy) > 1) {
      this.live[i] = 1;
      L[o] = E[e] = E[e + 3] = x;
      L[o + 1] = E[e + 1] = E[e + 4] = y;
      L[o + 2] = E[e + 2] = E[e + 5] = z;
      this.dark[i] = 0;
      return;
    }
    if (d < STEP) return;
    const ax = (dz / d) * half, az = (-dx / d) * half, at = this.head * 4 * F, k0 = this.dark[i], D = this.data;
    const put = (n: number, px: number, py: number, pz: number, u: number, q: number) => {
      const j = at + n * F;
      D[j] = px;
      D[j + 1] = py;
      D[j + 2] = pz;
      D[j + 3] = u;
      D[j + 4] = q;
      D[j + 5] = earth;
    };
    put(0, E[e], E[e + 1], E[e + 2], 0, k0);
    put(1, E[e + 3], E[e + 4], E[e + 5], 1, k0);
    put(2, x - ax, y, z - az, 0, k);
    put(3, x + ax, y, z + az, 1, k);
    E[e] = x - ax;
    E[e + 1] = E[e + 4] = y;
    E[e + 2] = z - az;
    E[e + 3] = x + ax;
    E[e + 5] = z + az;
    L[o] = x;
    L[o + 1] = y;
    L[o + 2] = z;
    this.dark[i] = k;
    if (this.from < 0) this.from = this.head;
    this.head = (this.head + 1) % SEGS;
    this.used = Math.min(SEGS, this.used + 1);
    this.count++;
  }

  flush() {
    if (!this.count) return;
    const per = 4 * F, first = Math.min(this.count, SEGS - this.from);
    this.geo.setDrawRange(0, this.used * 6);
    this.buf.clearUpdateRanges();
    this.buf.addUpdateRange(this.from * per, first * per);
    if (this.count > first) this.buf.addUpdateRange(0, (this.count - first) * per);
    this.buf.needsUpdate = true;
    this.from = -1;
    this.count = 0;
  }

  dispose() {
    this.geo.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
