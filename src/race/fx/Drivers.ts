import * as THREE from 'three/webgpu';
import { attribute, cameraViewMatrix, cos, float, mix, normalGeometry, positionGeometry, select, sin, varying, vec3, vec4 } from 'three/tsl';

/* eslint-disable @typescript-eslint/no-explicit-any */

const MAX = 4;

interface Person {
  id: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Seconds since the door opened; paces walked. */
  t: number;
  gait: number;
  /** Where he is off to: a unit heading, and how far. */
  dx: number;
  dz: number;
  far: number;
  suit: THREE.Color;
}

/**
 * Drivers who have climbed out of a wreck, unhurt: up out of the seat, a look round, and off to the barrier at a
 * jog, where they stand and watch. One draw for all of them; the graphics chip swings the arms and legs.
 */
export class Drivers {
  readonly mesh: THREE.Mesh;
  private data = new Float32Array(MAX * 12);
  private buf: THREE.InstancedInterleavedBuffer;
  readonly out: Person[] = [];

  constructor(private ground: (x: number, z: number, y: number) => number) {
    const base = figure(), g = new THREE.InstancedBufferGeometry();
    g.index = base.index;
    for (const k of Object.keys(base.attributes)) g.setAttribute(k, base.attributes[k]);
    this.buf = new THREE.InstancedInterleavedBuffer(this.data, 12).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedInterleavedBuffer;
    for (let i = 0; i < 3; i++) g.setAttribute(`w${i}`, new THREE.InterleavedBufferAttribute(this.buf, 4, i * 4));
    g.instanceCount = MAX;
    const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.8 }), at: any = attribute('w0', 'vec4'), how: any = attribute('w1', 'vec4'), suit: any = attribute('w2', 'vec4'), part: any = attribute('part', 'vec4');
    // part: x = which way it swings (0 trunk), y = height of the joint, z = 1 for the lower half of the limb, w = colour (0 suit, 1 dark, 2 helmet).
    const phase: any = how.x, swing: any = sin(phase).mul(part.x).mul(how.y), knee: any = part.z.mul(how.y).mul(sin(phase.mul(part.x.sign()).add(1.9)).mul(0.5).add(0.5)).mul(select(part.y.greaterThan(1.1), float(-1.5), float(1.4)));
    const bent = part.z.mul(select(part.y.greaterThan(1.1), float(-0.35), float(0)));
    const turn = (p: any, a: any, y: any) => {
      const q = p.y.sub(y), c = cos(a), s = sin(a);
      return vec3(p.x, y.add(q.mul(c)).sub(p.z.mul(s)), p.z.mul(c).add(q.mul(s)));
    };
    const low: any = select(part.y.greaterThan(1.1), float(1.12), float(0.48));
    const both = (p: any, move: boolean) => {
      const k = move ? turn(p, knee.add(bent), low) : turn(p, knee.add(bent), float(0));
      return turn(k, swing, move ? part.y : float(0));
    };
    let p: any = both(positionGeometry, true);
    // Leaning into the run; a little up and down with each step; rising out of the seat.
    p = turn(p, how.y.mul(-0.12), float(0.9)).add(vec3(0, (sin(phase.mul(2)) as any).abs().mul(how.y).mul(0.04).sub(how.z.mul(0.75)), 0));
    const c: any = cos(at.w), s: any = sin(at.w), spin = (q: any): any => vec3(q.x.mul(c).add(q.z.mul(s)), q.y, q.z.mul(c).sub(q.x.mul(s)));
    m.positionNode = at.xyz.add((spin(p) as any).mul(how.w));
    m.normalNode = (varying(cameraViewMatrix.mul(vec4(spin(both(normalGeometry, false)), 0)).xyz) as any).normalize();
    m.colorNode = varying(mix(mix(suit.xyz, vec3(0.015), part.w.clamp(0, 1)), vec3(0.75, 0.75, 0.72), part.w.sub(1).clamp(0, 1))) as any;
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.mesh.visible = false;
    this.mesh.name = 'race-drivers';
  }

  /** Climbs out at (x, y, z) on the side (dx, dz) and walks `far` metres that way. */
  add(id: number, x: number, y: number, z: number, dx: number, dz: number, far: number, suit: THREE.Color) {
    if (this.has(id)) return;
    if (this.out.length >= MAX) this.out.shift();
    this.out.push({ id, x, y, z, yaw: Math.atan2(dx, dz), t: 0, gait: 0, dx, dz, far, suit: suit.clone().lerp(WHITE, 0.15) });
  }

  has(id: number) {
    return this.out.some((p) => p.id === id);
  }

  remove(id: number) {
    const i = this.out.findIndex((p) => p.id === id);
    if (i >= 0) this.out.splice(i, 1);
  }

  update(dt: number) {
    this.mesh.visible = this.out.length > 0;
    if (!this.mesh.visible) return;
    const d = this.data;
    d.fill(0);
    this.out.forEach((p, i) => {
      p.t += dt;
      // Up and over the side; a breath, one look back; then off, and there he turns round to watch.
      const up = Math.min(1, p.t / 1.6), go = p.t < 1.6 ? 0.35 : p.t < 3 ? 0 : p.far > 0 ? 1 : 0, v = go === 1 ? 2.9 * Math.min(1, (p.t - 3) * 1.5) : go * 1.2;
      p.x += p.dx * v * dt;
      p.z += p.dz * v * dt;
      if (p.t > 3) p.far -= v * dt;
      p.gait += v * dt * 2.6;
      const want = Math.atan2(p.dx, p.dz) + ((p.t > 1.8 && p.t < 3) || p.far <= 0 ? Math.PI * 0.85 : 0);
      let a = want - p.yaw;
      a = Math.atan2(Math.sin(a), Math.cos(a));
      p.yaw += a * Math.min(1, dt * 5);
      const g = this.ground(p.x, p.z, p.y);
      d.set([p.x, p.y + (g - p.y) * up, p.z, p.yaw, p.gait, Math.min(1, v / 2.2) * 0.75, (1 - up) * 0.8, 1, p.suit.r, p.suit.g, p.suit.b, 0], i * 12);
      if (up >= 1) p.y = g;
    });
    this.buf.needsUpdate = true;
  }

  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
const WHITE = new THREE.Color(1, 1, 1);

/** A driver in overalls, gloves, boots and helmet, 1.78 m, facing +z. */
function figure() {
  const pos: number[] = [], nor: number[] = [], part: number[] = [], idx: number[] = [];
  const add = (g: THREE.BufferGeometry, swing: number, joint: number, low: number, tone: number) => {
    const o = pos.length / 3;
    pos.push(...g.attributes.position.array);
    nor.push(...g.attributes.normal.array);
    for (let i = 0; i < g.attributes.position.count; i++) part.push(swing, joint, low, tone);
    for (const i of g.index!.array) idx.push(i + o);
  };
  const limb = (r: number, l: number, x: number, y: number) => new THREE.CapsuleGeometry(r, l, 4, 10).translate(x, y, 0);
  add(new THREE.CapsuleGeometry(0.155, 0.34, 5, 14).scale(1.18, 1, 0.78).translate(0, 1.2, 0), 0, 0, 0, 0);
  add(new THREE.CylinderGeometry(0.17, 0.165, 0.05, 14).scale(1.05, 1, 0.8).translate(0, 1.0, 0), 0, 0, 0, 1);
  add(new THREE.SphereGeometry(0.145, 18, 14).scale(0.9, 1, 1.05).translate(0, 1.63, 0.01), 0, 0, 0, 2);
  add(new THREE.SphereGeometry(0.146, 14, 6, Math.PI * 0.08, Math.PI * 0.84, Math.PI * 0.38, Math.PI * 0.2).scale(0.92, 1, 1.08).translate(0, 1.63, 0.012), 0, 0, 0, 1);
  for (const s of [1, -1]) {
    add(limb(0.078, 0.34, s * 0.1, 0.7), s * 0.75, 0.92, 0, 0);
    add(limb(0.06, 0.32, s * 0.1, 0.27), s * 0.75, 0.92, 1, 0);
    add(new THREE.BoxGeometry(0.095, 0.09, 0.26).translate(s * 0.1, 0.045, 0.045), s * 0.75, 0.92, 1, 1);
    add(limb(0.052, 0.22, s * 0.225, 1.27), -s * 0.7, 1.42, 0, 0);
    add(limb(0.044, 0.2, s * 0.225, 0.99), -s * 0.7, 1.42, 1, 0);
    add(new THREE.SphereGeometry(0.052, 10, 8).translate(s * 0.225, 0.84, 0), -s * 0.7, 1.42, 1, 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('part', new THREE.Float32BufferAttribute(part, 4));
  g.setIndex(idx);
  return g;
}
