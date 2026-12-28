import * as THREE from 'three/webgpu';
import { loadCar } from '../../cars/baked';
import { roll } from '../../cars/roll';
import { RiderFall, type Ray } from '../../cars/RiderFall';
import { VisualCar } from '../../net/VisualCar';
import { retire } from '../../render/retire';
import { RIDE, S, W } from '../../sim/SimBridge';
import { FX } from '../link/types';
import type { Racer } from '../types';
import type { RaceCar } from './RaceCar';

/** Beyond this (m) wheels are not worth moving one by one. */
const NEAR = 130;

/** One of the other cars, as it is drawn. */
interface Shown {
  car: RaceCar;
  body: VisualCar;
  tag: THREE.Sprite;
  fall: RiderFall | null;
  brake: number;
  faded: boolean;
  /** How the paint was before it was made see-through. */
  solid: Map<THREE.Material, { transparent: boolean; opacity: number; depthWrite: boolean }> | null;
}

/** Everyone else's cars: the real bodies on the poses the physics gives them, their lamps, riders and names. */
export class Rivals {
  readonly root = new THREE.Group();
  readonly list: Shown[] = [];
  private qa = new THREE.Quaternion();
  private qb = new THREE.Quaternion();
  private v = new THREE.Vector3();
  names = true;

  constructor(private scene: THREE.Scene, cars: readonly RaceCar[], private ghosts: boolean, private ray: Ray) {
    this.root.name = 'rivals';
    scene.add(this.root);
    for (const car of cars) {
      if (car.index === 0) continue;
      const body = new VisualCar(car.def.id, car.racer.paint), tag = nameTag(car.racer);
      body.root.name = `rival-${car.id}`;
      this.root.add(body.root, tag);
      this.list.push({ car, body, tag, fall: body.car.rider ? new RiderFall(scene) : null, brake: 0, faded: false, solid: null });
    }
  }

  /** The full bodies these cars need: wait for them behind the loading screen. */
  static load(racers: readonly Racer[]) {
    const ids = new Set(racers.map((r) => r.car));
    return Promise.all([...ids].flatMap((id) => [loadCar(id).catch(() => null), loadCar(`${id}.far`).catch(() => null)]));
  }

  update(dt: number, alpha: number, eye: THREE.Vector3, night: boolean) {
    for (const r of this.list) {
      const { car, body, tag } = r;
      if (car.gone) {
        body.root.visible = tag.visible = false;
        r.fall?.hide();
        continue;
      }
      const a = car.sim.prev, b = car.sim.curr, root = body.root, p = S.pos, q = S.quat, c = body.car;
      root.position.set(a[p] + (b[p] - a[p]) * alpha, a[p + 1] + (b[p + 1] - a[p + 1]) * alpha, a[p + 2] + (b[p + 2] - a[p + 2]) * alpha);
      this.qa.set(a[q], a[q + 1], a[q + 2], a[q + 3]);
      root.quaternion.slerpQuaternions(this.qa, this.qb.set(b[q], b[q + 1], b[q + 2], b[q + 3]), alpha);
      const far = root.position.distanceTo(eye);
      body.update(0, 0, night, eye);
      if (far < NEAR) {
        // (A car somebody else drives is only led along here: its wheels go by the road under them and by what he sends.)
        const info = car.sim.carInfo, led = !car.local, steer = led ? car.frame.steer * 0.6 : a[S.steer] + (b[S.steer] - a[S.steer]) * alpha;
        const rolls = (car.vx * car.fx + car.vz * car.fz) / car.def.wheelRadius, locked = (car.frame.fx & FX.locked) !== 0;
        for (let i = 0; i < 4; i++) {
          const w = S.wheels + i * S.wheelStride, pivot = c.pivots[i];
          pivot.position.y = info.wheelMounts[i][1] - (a[w + W.susp] + (b[w + W.susp] - a[w + W.susp]) * alpha);
          pivot.rotation.y = i < 2 ? steer : 0;
          c.spinners[i].rotation.x = roll(c.spinners[i].rotation.x, led ? (locked && i < 2 ? 0 : rolls) : b[w + W.omega], dt);
        }
      }
      const on = b[S.brake] > 0.1 && b[S.speed] > 0.5 ? 1 : 0, tail = night ? 2.5 : 0.25;
      r.brake += (on - r.brake) * Math.min(1, dt * (on ? 40 : 18));
      c.tailLamp.emissiveIntensity = tail + (8 - tail) * r.brake;
      if (c.stopLamp) c.stopLamp.emissiveIntensity = 9 * r.brake;
      if (c.rider && r.fall) this.ride(r, b, dt);
      // (Where nobody ever touches they look solid, but for those one is about to drive through.)
      const thin = car.seeThrough && car.stop.stage === 'none' && (!this.ghosts || far < (r.faded ? 15 : 13));
      if (thin !== r.faded) this.fade(r, thin);
      // Names: near enough to read, not on the car right in front of one's nose.
      const show = this.names && far > 9 && far < 160;
      tag.visible = show;
      if (show) {
        tag.position.set(root.position.x, root.position.y + car.def.height * 0.6 + 0.9 + far * 0.012, root.position.z);
        const k = Math.max(0.55, far * 0.02);
        tag.scale.set(3.2 * k, 0.8 * k, 1);
        (tag.material as THREE.SpriteMaterial).opacity = Math.min(1, (160 - far) / 40, (far - 9) / 5);
      }
    }
  }

  private ride(r: Shown, s: Float32Array, dt: number) {
    const rider = r.body.car.rider!, fall = r.fall!, down = s[RIDE.down];
    if (down === 1 && rider.visible) {
      const seat = this.v.set(0, r.body.car.groundY + 1.05, -0.1).applyQuaternion(r.body.root.quaternion).add(r.body.root.position);
      fall.launch(seat, r.body.root.quaternion, new THREE.Vector3(r.car.vx, 0, r.car.vz));
      rider.visible = false;
    } else if (down !== 1 && !rider.visible) {
      rider.visible = true;
      fall.hide();
    }
    if (!rider.visible) fall.update(dt, this.ray);
  }

  /** See-through while nobody can touch it. (Same shaders before and after: only what they are fed changes, but for the blending.) */
  private fade(r: Shown, on: boolean) {
    r.faded = on;
    r.solid ??= new Map();
    r.body.car.root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      for (const m of Array.isArray(o.material) ? (o.material as THREE.Material[]) : [o.material as THREE.Material]) {
        // (Glass, tyres and trim are shared by every car of the kind: only what is this car's own.)
        if (m !== r.body.car.paint) continue;
        let was = r.solid!.get(m);
        if (!was) r.solid!.set(m, (was = { transparent: m.transparent, opacity: m.opacity, depthWrite: m.depthWrite }));
        m.transparent = on || was.transparent;
        m.opacity = on ? 0.4 : was.opacity;
        m.depthWrite = was.depthWrite;
      }
    });
  }

  /** All of them at once, to have the shaders ready. */
  fadeAll(on: boolean) {
    for (const r of this.list) this.fade(r, on);
  }

  of(id: number) {
    return this.list.find((r) => r.car.id === id);
  }

  dispose() {
    for (const r of this.list) {
      r.body.dispose();
      // (`retire` leaves the shapes of instanced meshes alone, as streets share theirs; a car's nuts, vents and wheels are its own.)
      r.body.car.root.traverse((o) => { if (o instanceof THREE.InstancedMesh) o.geometry.dispose(); });
      const m = r.tag.material as THREE.SpriteMaterial;
      m.map?.dispose();
      m.dispose();
      if (r.fall) {
        this.scene.remove(r.fall.root);
        retire(r.fall.root);
      }
    }
    this.list.length = 0;
    this.scene.remove(this.root);
    retire(this.root);
  }
}

/** Number on the driver's colour, and the name. */
function nameTag(r: Racer) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const g = c.getContext('2d')!, paint = `#${r.paint.toString(16).padStart(6, '0')}`;
  g.font = '600 30px "Barlow Condensed", system-ui, sans-serif';
  const w = Math.min(180, g.measureText(r.name).width), x = (256 - w - 66) / 2;
  g.fillStyle = 'rgba(10,12,16,0.72)';
  g.beginPath();
  g.roundRect(x, 10, w + 66, 44, 8);
  g.fill();
  g.fillStyle = paint;
  g.beginPath();
  g.roundRect(x, 10, 46, 44, 8);
  g.fill();
  const light = ((r.paint >> 16) & 255) * 0.3 + ((r.paint >> 8) & 255) * 0.59 + (r.paint & 255) * 0.11 > 140;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = light ? '#111' : '#fff';
  g.fillText(`${r.number}`, x + 23, 33);
  g.textAlign = 'left';
  g.fillStyle = '#fff';
  g.fillText(r.name, x + 55, 33, 180);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false, fog: false, toneMapped: false }));
  s.renderOrder = 5;
  return s;
}
