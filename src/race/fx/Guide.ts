import * as THREE from 'three/webgpu';
import type { Track } from '../../circuit/Track';
import type { DriveHelp, Helped } from '../help';

/** Arrows on the road, one every GAP metres of the lap, from just ahead of the car on. */
const N = 44, GAP = 6, UP = 0.045;
const GO = new THREE.Color(0.06, 1.5, 0.42), EASE = new THREE.Color(2.4, 1.15, 0.03), STOP = new THREE.Color(2.6, 0.07, 0.05);

/** The way round, painted on the road ahead for people who don't know the circuit: green to go, amber to ease off, red to brake. */
export class Guide {
  readonly mesh: THREE.InstancedMesh;
  private m = new THREE.Matrix4();
  private x = new THREE.Vector3();
  private y = new THREE.Vector3();
  private z = new THREE.Vector3();
  private size = new THREE.Vector3();
  private c = new THREE.Color();
  private l = { d: 0, v: 0 };
  private p;
  private q;

  constructor(private track: Track) {
    // A flat chevron pointing along +z.
    const w = 1.1, t = 1.7, h = 1.9, g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-w, 0, 0, 0, 0, h, 0, 0, h + t, -w, 0, t, w, 0, 0, w, 0, t], 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(Array.from({ length: 6 }, () => [0, 1, 0]).flat(), 3));
    g.setIndex([0, 3, 1, 1, 3, 2, 4, 1, 5, 5, 1, 2]);
    const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    this.mesh = new THREE.InstancedMesh(g, mat, N);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < N; i++) (this.mesh.setMatrixAt(i, this.m.makeScale(0, 0, 0)), this.mesh.setColorAt(i, GO));
    this.mesh.frustumCulled = false;
    this.mesh.name = 'race-guide';
    this.p = track.at(0);
    this.q = track.at(0);
  }

  update(on: boolean, c: Helped, help: DriveHelp) {
    this.mesh.visible = on;
    if (!on) return;
    const t = this.track, v = Math.max(0, c.speed), first = Math.ceil((c.s + 9) / GAP), { x, y, z, p, q } = this;
    for (let i = 0; i < N; i++) {
      const s = (first + i) * GAP, far = s - c.s, d = t.line(s, this.l).d, d2 = t.line(s + 2, this.l).d;
      t.at(s, p);
      t.at(s + 2, q);
      const px = p.x + p.dz * d, pz = p.z - p.dx * d, qx = q.x + q.dz * d2, qz = q.z - q.dx * d2, py = t.heightAt(t.wrap(s), d, px, pz), qy = t.heightAt(t.wrap(s + 2), d2, qx, qz);
      z.set(qx - px, qy - py, qz - pz).normalize();
      // Across the road, tilted as it is.
      const ax = px + p.dz * 0.7, az = pz - p.dx * 0.7;
      x.set(ax - px, t.heightAt(t.wrap(s), d + 0.7, ax, az) - py, az - pz).normalize();
      y.crossVectors(z, x).normalize();
      x.crossVectors(y, z);
      // How hard one has to brake from here to be slow enough there.
      const w = help.plan.at(s + 2), need = (v * v - w * w) / (2 * Math.max(6, far));
      if (need > 5.5) this.c.copy(STOP);
      else if (need > 1.5) this.c.copy(EASE);
      else this.c.copy(GO);
      // Smaller towards the far end, so that they come up instead of popping in.
      const k = Math.min(1, (N - i) / 8);
      this.m.makeBasis(x, y, z).scale(this.size.set(k, 1, k)).setPosition(px + y.x * UP, py + y.y * UP, pz + y.z * UP);
      this.mesh.setMatrixAt(i, this.m);
      this.mesh.setColorAt(i, this.c);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}
