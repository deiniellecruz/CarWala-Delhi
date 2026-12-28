import * as THREE from 'three/webgpu';
import { attribute, cameraViewMatrix, cos, cross, exp, float, max, min, mix, normalGeometry, normalize, positionGeometry, sin, smoothstep, uniform, varying, vec3, vec4 } from 'three/tsl';
import { Ring } from './ring';

/* eslint-disable @typescript-eslint/no-explicit-any */

const CAP = 900, F = 20;

/**
 * Small hard bits: carbon splinters, flakes of paint, glass, strips of rubber, gravel, clods. They fly, bounce
 * twice, tumble, come to rest and lie on the track for a while. One lit draw; the processor only throws them.
 */
export class Shards {
  readonly mesh: THREE.Mesh;
  readonly ring: Ring;
  private clock = 0;
  private now = uniform(0);

  constructor() {
    this.ring = new Ring(CAP, F, splinter());
    const a: any = attribute('a0', 'vec4'), b: any = attribute('a1', 'vec4'), c: any = attribute('a2', 'vec4'), d: any = attribute('a3', 'vec4'), e: any = attribute('a4', 'vec4');
    const m = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide });
    const t = (this.now as any).sub(a.w), g = float(9.8), life = d.w, floor = b.w;
    // First flight, down to the road; then a second, lower one; then sliding to a stop.
    const h = max(a.y.sub(floor), 0), T1 = b.y.add(b.y.mul(b.y).add(h.mul(g).mul(2)).sqrt()).div(g).toVar(), v2 = T1.mul(g).sub(b.y).mul(e.y).toVar(), T2 = v2.mul(2).div(g).toVar();
    const t1 = min(t, T1), t2 = min(max(t.sub(T1), 0), T2), t3 = max(t.sub(T1).sub(T2), 0);
    const y = t.lessThan(T1).select(a.y.add(b.y.mul(t)).sub(g.mul(0.5).mul(t).mul(t)), floor.add(v2.mul(t2)).sub(g.mul(0.5).mul(t2).mul(t2)));
    const slide = float(1).sub(exp(t3.mul(-4))).div(4).mul(0.3), run = t1.add(t2.mul(0.55)).add(slide);
    const at = vec3(a.x.add(b.x.mul(run)), y.add(c.y.mul(0.5)).add(0.004), a.z.add(b.z.mul(run)));
    // Tumbling in the air, flat on the road once it lies.
    const turn = c.w.mul(t1.add(t2.mul(0.6))), rest = smoothstep(0, 0.12, t3), ax = normalize(vec3(sin(e.x.mul(40)), sin(e.x.mul(91)).mul(0.35), cos(e.x.mul(40))));
    const ang: any = mix(turn, float(0), rest), yaw = e.x.mul(6.28);
    const rot = (p: any) => {
      const q = vec3(p.x.mul(cos(yaw)).sub(p.z.mul(sin(yaw))), p.y, p.x.mul(sin(yaw)).add(p.z.mul(cos(yaw)))), s = sin(ang), k = cos(ang);
      return q.mul(k).add(cross(ax, q).mul(s)).add(ax.mul(ax.dot(q)).mul(float(1).sub(k)));
    };
    const gone = t.greaterThan(life).or(t.lessThan(0)), shrink = gone.select(float(0), smoothstep(life, life.mul(0.92), t));
    m.positionNode = at.add(rot(positionGeometry.mul(c.xyz).mul(shrink)));
    m.normalNode = varying(cameraViewMatrix.mul(vec4(rot(normalGeometry.div(max(c.xyz, 0.002)).normalize()), 0)).xyz).normalize();
    m.colorNode = varying(d.xyz) as any;
    const finish: any = varying(e.z);
    m.roughnessNode = finish;
    m.metalnessNode = varying(e.w);
    this.mesh = new THREE.Mesh(this.ring.geo, m);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = true;
    this.mesh.visible = false;
    this.mesh.name = 'race-shards';
  }

  /** One bit: size x, thickness, length (m), colour (linear), life (s), bounce 0..1, roughness, metalness. */
  add(x: number, y: number, z: number, vx: number, vy: number, vz: number, sx: number, sy: number, sz: number, r: number, g: number, b: number, ground: number, life: number, bounce = 0.35, rough = 0.5, metal = 0) {
    const o = this.ring.take(this.clock + life), d = this.ring.data;
    d[o] = x;
    d[o + 1] = Math.max(y, ground + 0.01);
    d[o + 2] = z;
    d[o + 3] = this.clock;
    d[o + 4] = vx;
    d[o + 5] = vy;
    d[o + 6] = vz;
    d[o + 7] = ground;
    d[o + 8] = sx;
    d[o + 9] = sy;
    d[o + 10] = sz;
    d[o + 11] = (Math.random() * 2 - 1) * 22;
    d[o + 12] = r;
    d[o + 13] = g;
    d[o + 14] = b;
    d[o + 15] = life;
    d[o + 16] = Math.random();
    d[o + 17] = bounce;
    d[o + 18] = rough;
    d[o + 19] = metal;
  }

  tick(dt: number) {
    this.clock += dt;
    this.now.value = this.clock;
  }

  flush(force = false) {
    this.ring.flush();
    this.mesh.visible = force || this.clock < this.ring.until;
  }

  dispose() {
    this.ring.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

/** A torn, bent plate about 1 × 1 × 1: five uneven corners round a raised middle, with an underside. */
function splinter() {
  const rim: [number, number, number][] = [[-0.5, 0.1, -0.35], [0.05, -0.35, -0.5], [0.5, 0.2, -0.15], [0.32, -0.3, 0.5], [-0.38, 0.35, 0.4]], pos: number[] = [];
  const top = [0.02, 0.5, 0.02], low = [0.02, -0.5, 0.02];
  rim.forEach((p, i) => {
    const q = rim[(i + 1) % rim.length];
    pos.push(...top, ...q, ...p, ...low, ...p, ...q);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  g.setIndex(Array.from({ length: pos.length / 3 }, (_, i) => i));
  return g;
}
