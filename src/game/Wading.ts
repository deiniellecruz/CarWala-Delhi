import * as THREE from 'three/webgpu';
import { ShapeUtils, Vector2 } from 'three/webgpu';
import { WaterAudio } from '../audio/WaterAudio';
import { carById, type CarDef } from '../cars/catalog';
import { Flotsam } from '../env/Flotsam';
import { Shore, applyWaterNodes, waterU } from '../env/Water';
import { Kind, WaterMap } from '../env/WaterMap';
import { WaterSim, type Hull } from '../env/WaterSim';
import { Splash, Spray } from '../render/Splash';
import { S } from '../sim/SimBridge';
import type { Game } from './Game';
import { SIM_HZ } from './Game';
import { Afloat, wade } from './wade';

const STEP = 1 / SIM_HZ;
/** From the driver's seat the car goes down only this far (m), so that the floor stays dry; the water round it comes up the rest of the way. */
const DRY = 0.13;
/** Nitro in the water: so many times the paddling. */
const JET = 1.75;
/** Coming down on water faster than this (m/s, forwards) it skips like a stone, with this share of its fall. */
const SKIP = 12, BOUNCE = 0.5;
/** How far the eye stays above the water (m). */
const EYE = 0.28;
/** A breath of wind on still water (m/s). */
const BREEZE = { x: 0.05, z: 0.03 };
/** Rings waiting for a drop to land. */
const RINGS = 40;

/**
 * The player's car (and whatever else gets wet) in the lakes, the river and the pools: how deep it stands, the
 * drag, lift and lost grip that come with it, the ripples and spray it makes, and the sound.
 *
 * The ground is flat everywhere, water included. How the car lies in the water is therefore worked out beside the
 * physics (Afloat in wade.ts) and it is drawn that much lower: the flat sheet hides what is under water, and
 * nothing of the map has to move. Drag, current, lost weight and paddling go back into the physics as pushes.
 */
export class Wading {
  map: WaterMap | null = null;
  readonly splash = new Splash();
  readonly sim: WaterSim;
  readonly audio: WaterAudio;
  readonly float = new Afloat();
  /** Marigolds, leaves and foam on the water round the car. */
  readonly bits: Flotsam;
  /** The current where the car is (m/s). */
  readonly stream = { x: 0, z: 0 };
  /** Water at the front and rear axles (m), and the average as a share of a deep ford (0..1). */
  front = 0;
  rear = 0;
  deep = 0;
  private shore: Shore | null = null;
  private hull: Hull = { x: 0, z: 0, yaw: 0, hw: 0.8, hl: 1.9, depth: 0 };
  private def!: CarDef;
  private w = { sd: 0, kind: 0 };
  private vel = { x: 0, y: 0, z: 0 };
  private beds = new Float32Array(4);
  private motion = { vx: 0, vz: 0, sy: 0, cy: 1, yaw: 0, steer: 0, drive: 0, ux: 0, uz: 0 };
  private fitted = '';
  private wasOver = 1;
  private lastX = 0;
  private lastZ = 0;
  private fine = 2;
  private owed = 0;
  private wheelT = 0;
  private idleT = 0;
  private fishT = 2;
  private rainT = 0;
  private otherT = 0;
  private flip = 1;
  private wetFor = 0;
  private fell = 0;
  private slapT = 0;
  // A ring for some of the drops, when each comes down: time left, x, z, strength.
  private rings = new Float32Array(RINGS * 4);
  private ringAt = 0;
  private ringsLeft = 0;
  private sky = new THREE.Color();
  private sunCol = new THREE.Color();
  private lamp = new THREE.Vector3();
  private lampDir = new THREE.Vector3();

  constructor(private g: Game) {
    this.sim = new WaterSim(g.r.renderer);
    this.audio = new WaterAudio(g.audio);
    this.bits = new Flotsam();
    g.scene.add(this.sim.sheet, this.splash.mesh, this.bits.mesh);
    g.skid.water = (x, z) => (this.deep > 0 ? this.map!.depth(x, z) : 0);
    g.hooks.frame.push((dt) => this.update(g.frozen ? 0 : dt));
    g.hooks.step.push(() => this.step());
    // Behind the title screen: the outlines take a few hundredths of a second to sort.
    const build = () => {
      this.map = new WaterMap(g.graph);
      g.graph.shallows.map = this.map;
      g.graph.shallows.onSplash = (x, z, power) => void this.struck(x, 0, z, power);
      this.shore = new Shore(this.map);
      this.rivers();
      this.sim.warm();
    };
    if (typeof requestIdleCallback === 'function') requestIdleCallback(build, { timeout: 5000 });
    else setTimeout(build, 1500);
  }

  /** Stretches of the river whose middle lies past the city's edge are in no street tile: their water is made here. */
  private rivers() {
    const inCity = (x: number, z: number) => this.g.world.rects.some((r) => x >= r[0] && x <= r[2] && z >= r[1] && z <= r[3]);
    const pos: number[] = [];
    for (const b of this.map!.bodies) {
      if (b.area < 2000 || inCity(b.x, b.z)) continue;
      const ring = Array.from({ length: b.pts.length / 2 }, (_, i) => new Vector2(b.pts[i * 2], b.pts[i * 2 + 1]));
      for (const t of ShapeUtils.triangulateShape(ring, [])) {
        const [p, q, r] = t.map((i) => ring[i]), up = (q.y - p.y) * (r.x - p.x) - (q.x - p.x) * (r.y - p.y) > 0;
        for (const v of up ? [p, q, r] : [p, r, q]) pos.push(v.x, 0.02, v.y);
      }
    }
    if (!pos.length) return;
    const geo = new THREE.BufferGeometry(), mat = new THREE.MeshStandardMaterial();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    applyWaterNodes(mat);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'rivers';
    mesh.receiveShadow = true;
    this.g.scene.add(mesh);
  }

  /** How far a car (of the catalogue) at (x, z) is drawn below the flat ground the game has it on. */
  sink(x: number, z: number, id: string) {
    if (!this.map?.wide(x, z)) return 0;
    const d = this.map.depth(x, z);
    return d <= 0 ? 0 : Math.min(d, wade(carById(id)).limit - 0.06 + Math.sin(performance.now() * 0.0031 + x) * 0.02);
  }

  /** Before each step of the physics. */
  private step() {
    const g = this.g, b = this.beds, car = this.float;
    if (!this.map || g.paused || (!car.wet && b[0] + b[1] + b[2] + b[3] <= 0)) return;
    const sim = g.sim, s = sim.curr, v = sim.carVelocity(this.vel), m = this.motion, t = s[S.throttle] - s[S.brake];
    m.sy = Math.sin(g.carYaw);
    m.cy = Math.cos(g.carYaw);
    m.vx = v.x;
    m.vz = v.z;
    m.yaw = s[S.yawRate];
    m.steer = s[S.steer];
    // (Afloat the brake paddles backwards: carried along, it never stands still enough for reverse gear.)
    // (And nitro pushes on the water as well as on the road.)
    m.drive = s[S.gear] < 0 ? -t : t * (g.nitro.active ? JET : 1);
    m.ux = this.stream.x;
    m.uz = this.stream.z;
    car.step(STEP, b, m);
    // How far its left side and its nose are up in the physics.
    const q = S.quat, lean = 2 * (s[q] * s[q + 1] + s[q + 3] * s[q + 2]), rear = 2 * (s[q + 1] * s[q + 2] - s[q + 3] * s[q]);
    car.push(this.give, STEP, this.mass(), s[S.pos], s[S.pos + 1], s[S.pos + 2], lean, rear, m);
    this.pose();
  }
  private give = (ix: number, iy: number, iz: number, px: number, py: number, pz: number) => this.g.sim.applyCarImpulse(ix, iy, iz, px, py, pz);
  private massIx = -1;
  private mass() {
    if (this.massIx < 0) this.massIx = this.g.sim.paramIndex('mass');
    return this.g.sim.getParam(this.massIx) || 1100;
  }

  /** Draws the car as it lies in the water. */
  private pose() {
    const g = this.g, car = g.car, f = this.float, ground = car.car?.groundY ?? -0.45;
    // (With the water carrying it the springs push the body up: that belongs under water too.)
    const deep = f.y + THREE.MathUtils.clamp(g.sim.curr[S.pos + 1] + ground, 0, 0.3) * Math.min(1, f.y * 6);
    let up = 0;
    if (g.rig.inside && this.def.style !== 'bike') {
      const seat = car.seat, eye = seat ? seat.eye.y + (seat.mount?.position.y ?? 0) - ground : 1.1;
      up = Math.max(0, Math.min(deep, eye - EYE) - DRY);
      car.sink = Math.min(DRY, deep);
    } else car.sink = deep;
    waterU.rise.value = up;
    car.dip = f.pitch;
    car.list = f.roll;
    g.rig.floor = f.y > 0.05 ? 0.02 + up + EYE : -99;
  }

  private update(dt: number) {
    const g = this.g, map = this.map;
    if (!map || dt <= 0) return;
    const s = g.sim.curr, x = s[S.pos], z = s[S.pos + 2], home = !g.indoors && map.wide(x, z), car = this.float;
    if (home) this.shore!.update(x, z);
    const id = g.save.data.current, def = (this.def = carById(id));
    if (this.fitted !== id) {
      this.fitted = id;
      car.fit(def);
      const sh = def.shape, half = def.length / 2, open = def.style === 'auto' || !!def.model;
      // (Windscreen to rear window; the van's nose is its windscreen, the racer's cockpit a tub.)
      if (def.model === 'f1') (waterU.cabin.value as THREE.Vector4).set(-0.9, 1, 0.36, 0);
      else (waterU.cabin.value as THREE.Vector4).set(-half + Math.max(0.2, sh?.rwRear ?? 0), half - (sh ? sh.wsFront - 0.1 : 0.35), def.width / 2 - 0.1, open ? 0 : 1);
      car.clear();
    }
    const quality = g.settings.quality;
    waterU.fine.value = this.fine = quality === 'low' ? 0 : quality === 'medium' ? 1 : 2;
    const sy = Math.sin(g.carYaw), cy = Math.cos(g.carYaw), arm = def.wheelbase * 0.5, hw = def.width * 0.45;
    // On a bridge, a ramp or in the air the water is somewhere below.
    const under = s[S.pos + 1] + (g.car.car?.groundY ?? -0.45), over = 1 - THREE.MathUtils.smoothstep(under, 0.3, 0.65);
    const jumped = Math.abs(x - this.lastX) + Math.abs(z - this.lastZ) > 12;
    this.lastX = x;
    this.lastZ = z;
    const b = this.beds, f0 = this.front, r0 = this.rear;
    for (let i = 0; i < 4; i++) {
      const e = i < 2 ? arm : -arm, l = i & 1 ? -hw : hw;
      b[i] = home && over > 0 ? map.depth(x + sy * e + cy * l, z + cy * e - sy * l) * over : 0;
    }
    if (jumped) {
      // Set down somewhere else: at rest there.
      car.clear();
      car.y = Math.min(car.rest, (b[0] + b[1] + b[2] + b[3]) / 4);
    } else if (this.wasOver <= 0 && over > 0) {
      const v = g.sim.carVelocity(this.vel);
      if (this.fell < -2 && Math.hypot(v.x, v.z) > SKIP && b[0] + b[1] + b[2] + b[3] > 0.4) g.sim.applyCarImpulse(0, this.mass() * Math.min(4.5, -this.fell * (1 + BOUNCE)), 0, x, s[S.pos + 1], z);
      else car.plunge(-this.fell);
    }
    this.wasOver = over;
    if (!car.wet && b[0] + b[1] + b[2] + b[3] <= 0) {
      if (g.car.sink || waterU.rise.value) {
        car.clear();
        this.pose();
      }
      car.soaked = Math.max(0, car.soaked - dt * 0.25);
    }
    this.front = car.at(1);
    this.rear = car.at(-1);
    if (home) {
      map.at(x, z, this.w);
      map.flow(x, z, this.w.sd, this.w.kind, this.stream);
      if (this.w.kind !== Kind.River && this.w.sd > 0) Object.assign(this.stream, BREEZE);
    } else this.stream.x = this.stream.z = 0;
    const depth = car.y;
    this.deep = Math.min(1, depth / 0.55);
    g.soak = Math.min(1, depth * 2.2);
    // Wet brakes bite late.
    g.bite = 1 - 0.45 * car.soaked * THREE.MathUtils.smoothstep(s[S.speed], 1, 3);

    const v = g.sim.carVelocity(this.vel), sp = Math.hypot(v.x, v.z);
    this.audio.update(this.deep, sp, s[S.rpm] / (def.params.redline ?? 7000));
    if (!home) this.fishT = 2;
    const hull = this.hull;
    hull.x = x;
    hull.z = z;
    hull.yaw = g.carYaw;
    hull.hw = def.width / 2;
    hull.hl = def.length / 2;
    hull.depth = Math.min(1, depth / 0.4);
    if (depth > 0) {
      this.wetFor = 5;
      this.drive(dt, x, z, sp, v, Math.max(0, this.front - f0), Math.max(0, this.rear - r0));
    } else if (this.wetFor > 0) this.drip(dt, x, z);
    if (over <= 0) this.fell = Math.min(0, v.y);
    this.bits.update(dt, x, z, home, map, hull, sp, this.fine);
    if (home) this.others(dt, x, z);
    this.land(dt);
    const churn = this.deep * THREE.MathUtils.smoothstep(sp, 1.5, 8) * 0.06;
    this.sim.update(dt, hull, churn, this.stream, this.fine);
    const p = g.car.position;
    (waterU.hull.value as THREE.Vector4).set(p.x, p.z, sy, cy);
    (waterU.half.value as THREE.Vector4).set(hull.hw, hull.hl, def.style === 'bike' ? 0 : Math.min(1, depth * 4), g.rig.inside ? 1 : 0);

    // The light on the spray.
    const e = g.env, day = 1 - e.night;
    if (this.splash.live) {
      this.sky.copy(e.fog.color).multiplyScalar(1.05 + 0.35 * day).addScalar(0.03);
      this.sky.r += 0.085 * e.night;
      this.sky.g += 0.075 * e.night;
      this.sky.b += 0.07 * e.night;
      this.sunCol.copy(e.sun.color).multiplyScalar(e.sun.intensity * 0.2 * (1 - 0.7 * e.night));
      this.lampDir.set(sy, -0.03, cy);
      this.lamp.set(x + sy * hull.hl * 0.8, 0.5, z + cy * hull.hl * 0.8);
    }
    this.splash.update(dt, this.sky, this.sunCol, e.sunDir, this.lamp, this.lampDir, e.lampsOn ? 1 : 0);
  }

  /** Bow sheets, wheel spray, ripples and the splash on the way in. */
  private drive(dt: number, x: number, z: number, sp: number, v: { x: number; y: number; z: number }, inF: number, inR: number) {
    const def = this.def, sim = this.sim, fx = this.splash, sy = Math.sin(this.g.carYaw), cy = Math.cos(this.g.carYaw);
    const hw = def.width / 2, back = v.x * sy + v.z * cy < 0 ? -1 : 1, arm = def.wheelbase * 0.5 * back;
    const ux = sp > 0.1 ? v.x / sp : sy, uz = sp > 0.1 ? v.z / sp : cy;
    // The end that leads.
    const lead = back > 0 ? this.front : this.rear, trail = back > 0 ? this.rear : this.front, inLead = back > 0 ? inF : inR;
    const dp = Math.min(1, lead / 0.3), size = def.style === 'bike' ? 0.6 : Math.min(1.35, def.width / 1.6);
    // A body hitting the water: thrown out to both sides, higher the faster.
    let burst = 0;
    if (sp > 2.5 && inLead > 0) burst = Math.min(110, inLead * sp * 60);
    if (this.fell < -1.5) {
      burst = 70;
      sim.drop(x, z, 1.6, -0.35, true);
      this.audio.splash(Math.min(1, -this.fell / 8));
    }
    this.fell = 0;
    this.slapT -= dt;
    if (burst > 5 && this.slapT <= 0) {
      this.slapT = 0.5;
      this.audio.splash(Math.min(1, sp / 17));
      sim.drop(x + sy * arm, z + cy * arm, 1.1, 0.05 + Math.min(0.2, sp * 0.012), true);
    }
    const steady = sp > 1.6 ? Math.min(420, 44 * (sp - 1.6) ** 1.15) * dp * size : 0;
    this.owed = Math.min(200, this.owed + steady * dt + burst * size);
    const quick = Math.min(1, sp / 14);
    while (this.owed >= 1) {
      this.owed--;
      const side = Math.random() < 0.5 ? -1 : 1, rx = cy * side, rz = -sy * side, q = Math.random(), late = Math.random();
      if (q < 0.62) {
        // The bow: a sheet folding out from in front of each leading wheel.
        const at = arm + back * (0.55 - late * 0.9), out = hw * (0.75 + Math.random() * 0.3), k = 0.55 + Math.random() * 0.55;
        const lift = (0.7 + sp * 0.2) * k, wide = (0.9 + sp * 0.3) * k, on = sp * (0.25 + Math.random() * 0.3);
        this.throw(q < 0.24 ? Spray.Sheet : Spray.Drops, x + sy * at + rx * out, 0.03 + Math.random() * 0.12, z + cy * at + rz * out,
          ux * on + rx * wide, Math.min(5.2, lift), uz * on + rz * wide, 0.45 + quick * 0.45 + Math.random() * 0.25, (0.16 + quick * 0.24 + Math.random() ** 2 * 0.34) * size, 1.2 + quick * 1.1);
      } else if (q < 0.85 && trail > 0.03) {
        // Off the trailing wheels, up and back.
        const at = -arm - back * 0.35, k = 0.5 + Math.random() * 0.6;
        this.throw(q < 0.68 ? Spray.Sheet : Spray.Drops, x + sy * at + rx * hw * 0.8, 0.06, z + cy * at + rz * hw * 0.8,
          ux * sp * 0.2 + rx * (0.3 + sp * 0.08) * k, (0.6 + sp * 0.21) * k, uz * sp * 0.2 + rz * (0.3 + sp * 0.08) * k, 0.4 + quick * 0.4 + Math.random() * 0.2, (0.12 + quick * 0.2 + Math.random() * 0.12) * size, 1.5);
      } else if (sp > 4)
        fx.add(Spray.Mist, x - ux * hw + rx * hw * 1.1, 0.35 + Math.random() * 0.3, z - uz * hw + rz * hw * 1.1, ux * sp * 0.4 + rx * (0.5 + sp * 0.08), 0.5 + sp * 0.07, uz * sp * 0.4 + rz * (0.5 + sp * 0.08),
          0.7 + Math.random() * 0.6, (0.6 + quick * 0.7) * size, 1.6);
    }
    // Skimming: a rooster tail stands up behind the driven wheels.
    if (this.float.plane > 0.3 && Math.random() < dt * 55 * this.float.plane) {
      const o = -arm - back * 0.7, side = (Math.random() - 0.5) * hw * 1.4, k = 0.7 + Math.random() * 0.5, up = Math.min(6.5, 1.4 + sp * 0.28) * k;
      this.throw(Math.random() < 0.6 ? Spray.Sheet : Spray.Drops, x + sy * o + cy * side, 0.1, z + cy * o - sy * side, ux * sp * 0.35 + cy * side * 0.8, up, uz * sp * 0.35 - sy * side * 0.8, 0.8 + Math.random() * 0.4, (0.3 + Math.random() * 0.35) * size, 1.9);
    }
    // Each wheel stirs; a car standing still trembles with its engine, and the water shows it.
    if (sp > 0.35 && (this.wheelT -= dt) <= 0) {
      this.wheelT = 0.06;
      this.flip = -this.flip;
      const amp = 0.006 + Math.min(0.03, sp * 0.0045);
      for (let i = 0; i < 4; i++) {
        const l = i & 1 ? hw * 0.8 : -hw * 0.8, o = i < 2 ? arm : -arm;
        sim.drop(x + sy * o + cy * l, z + cy * o - sy * l, 0.36, amp * this.flip * (i & 1 ? 1 : -1), sp > 2.2 && i > 1);
      }
    } else if (sp <= 0.35 && (this.idleT -= dt) <= 0) {
      this.idleT = 0.3 + Math.random() * 0.5;
      const l = (Math.random() < 0.5 ? -1 : 1) * hw * 1.05, o = (Math.random() * 2 - 1) * arm;
      sim.drop(x + sy * o + cy * l, z + cy * o - sy * l, 0.5, 0.07 + Math.random() * 0.05);
    }
  }

  /** One sprite, and for one in five of them a ring where it comes down. */
  private throw(kind: 0 | 1, x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, spread: number) {
    this.splash.add(kind, x, y, z, vx, vy, vz, life, size, spread);
    if (Math.random() < 0.2) {
      const t = vy / 4.9, k = t * 0.8;
      this.ring(t, x + vx * k, z + vz * k, 0.02 + size * 0.045);
    }
  }

  private ring(t: number, x: number, z: number, up: number) {
    const i = this.ringAt * 4, r = this.rings;
    this.ringAt = (this.ringAt + 1) % RINGS;
    if (r[i] <= 0) this.ringsLeft++;
    r[i] = Math.max(0.01, t);
    r[i + 1] = x;
    r[i + 2] = z;
    r[i + 3] = up;
  }

  private land(dt: number) {
    if (!this.ringsLeft) return;
    const r = this.rings;
    for (let i = 0; i < RINGS * 4; i += 4) {
      if (r[i] <= 0 || (r[i] -= dt) > 0) continue;
      this.ringsLeft--;
      if (this.map!.depth(r[i + 1], r[i + 2]) > 0) this.sim.drop(r[i + 1], r[i + 2], 0.3, -r[i + 3]);
    }
  }

  /** Out of the water again: it runs off the sills for a few seconds. */
  private drip(dt: number, x: number, z: number) {
    this.wetFor -= dt;
    // In streams at first, then drop by drop.
    const k = this.wetFor / 5;
    this.owed = Math.min(6, this.owed + dt * (20 + 130 * k * k * k) * k);
    const sy = Math.sin(this.g.carYaw), cy = Math.cos(this.g.carYaw), hw = this.def.width / 2;
    while (this.owed >= 1) {
      this.owed--;
      const l = (Math.random() < 0.5 ? -1 : 1) * hw * 0.95, o = (Math.random() - 0.5) * this.def.length * 0.85;
      this.splash.add(k > 0.7 && Math.random() < 0.4 ? Spray.Sheet : Spray.Drops, x + sy * o + cy * l, 0.2 + this.float.rest * 0.4 * Math.random(), z + cy * o - sy * l, this.vel.x * 0.85, -0.2, this.vel.z * 0.85, 0.24, 0.12 + 0.12 * k, 0.4);
    }
  }

  /** Rain, fish and insects, and anyone else in the water near the car. */
  private others(dt: number, x: number, z: number) {
    if (this.map!.at(x, z, this.w).sd < -11) return;
    const sim = this.sim, map = this.map!, rain = this.g.env.rain;
    if (rain > 0.05 && (this.rainT -= dt) <= 0) {
      this.rainT = 0.05 / rain;
      this.speck(x, z, 14, 0.26, -0.012 - Math.random() * 0.01);
    }
    if ((this.fishT -= dt) <= 0) {
      this.fishT = 1.2 + Math.random() * 3.5;
      this.speck(x, z, 16, 0.4, -0.06 - Math.random() * 0.05);
    }
    if ((this.otherT -= dt) > 0) return;
    this.otherT = 0.09;
    this.flip = -this.flip;
    let left = 10;
    for (const a of this.g.traffic.agents) {
      if (left <= 0) break;
      if (Math.abs(a.x - x) > 20 || Math.abs(a.z - z) > 20 || a.y > 0.5 || (a.speed < 0.3 && a.knock <= 0) || map.depth(a.x, a.z) < 0.03) continue;
      sim.drop(a.x, a.z, Math.max(0.4, a.half[0]), 0.035 * this.flip, a.speed > 2.5);
      left--;
    }
    for (const p of this.g.crowd.peds) {
      if (left <= 0) break;
      if (Math.abs(p.x - x) > 18 || Math.abs(p.z - z) > 18 || p.y > 0.5 || p.idle > 0 || map.depth(p.x, p.z) < 0.03) continue;
      sim.drop(p.x, p.z, 0.3, 0.02 * this.flip);
      left--;
    }
  }

  private speck(x: number, z: number, reach: number, r: number, up: number) {
    const a = Math.random() * 6.283, d = 2 + Math.sqrt(Math.random()) * reach, px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d;
    if (this.map!.depth(px, pz) > 0.12) this.sim.drop(px, pz, r, up);
  }

  /** A round or a blast at (x, y, z): `power` 0..1. True if it struck water, which takes the place of dust and scorch marks. */
  struck(x: number, y: number, z: number, power: number) {
    const map = this.map;
    if (!map || y > 0.6 + power || !map.wide(x, z) || map.depth(x, z) < 0.04) return false;
    const fx = this.splash, cam = this.g.camera.position, away = Math.hypot(cam.x - x, cam.z - z);
    this.sim.drop(x, z, 0.3 + power * 2.2, -0.06 - power * 0.34, power > 0.3);
    const n = Math.round(3 + power * 90);
    for (let i = 0; i < n; i++) {
      // A column straight up, a crown round it.
      const a = Math.random() * 6.283, up = Math.random(), r = 0.1 + power * (0.4 + Math.random() * 0.8), core = i % 3 === 0;
      const out = core ? 0.3 + power * 1.2 : 0.5 + power * (2.5 + Math.random() * 4.5), lift = (core ? 1.8 + power * 11 : 1.2 + power * 6.5) * (0.55 + up * 0.5);
      const c = Math.cos(a), s = Math.sin(a), life = Math.min(2, (2 * lift) / 9.8 + 0.1);
      fx.add(i % 5 < 3 ? Spray.Sheet : Spray.Drops, x + c * r, 0.05, z + s * r, c * out, lift, s * out, life, 0.14 + power * (0.6 + Math.random() * 0.7), 1 + power);
      if (power > 0.3 && i % 6 === 0) {
        fx.add(Spray.Mist, x + c * r, 0.6, z + s * r, c * out * 0.8, lift * 0.6, s * out * 0.8, 1.2 + up, 1.4, 1.8);
        this.ring(life, x + c * out * life * 0.7, z + s * out * life * 0.7, 0.07);
      }
    }
    this.audio.splash(0.12 + power * 0.88, Math.min(1, 1.2 / (1 + away / (12 + power * 40))) * (0.35 + power * 0.65));
    return true;
  }
}
