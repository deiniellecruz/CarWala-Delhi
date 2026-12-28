import * as THREE from 'three/webgpu';
import { rollBlur } from '../../cars/roll';
import { measureTyres, newTyre, TyreSet, type TyreFit, type TyreLook } from '../../cars/raceTyres';
import type { BuiltCar } from '../../cars/CarModel';
import type { CarDef } from '../../cars/catalog';
import type { Located, Track } from '../../circuit/Track';
import type { Game } from '../../game/Game';
import { kindsIn, wake } from '../../render/wake';
import { PART, type TrackWeather } from '../types';
import { Puff, RaceAir } from './Air';
import { Body, crackedGlass, PARTS } from './Body';
import { Drivers } from './Drivers';
import { own, type FxFrame, type FxView } from './kinds';
import { Loose, looseMaterial, type Lie } from './Loose';
import { Marks } from './Marks';
import { Shards } from './Shards';
import { Sparks } from './Sparks';

export type { FxFrame, FxView } from './kinds';

/** Cars at once, and loose wheels whose cars are gone from the slots: 4 tyres each. */
const CARS = 10;
/** CarFrame.fx bits. */
const FX = { fire: 1, smoke: 2, locked: 4, sparks: 8, rainLight: 32 };
/** Beyond this from the camera a car throws up nothing (m); spray thins out before. */
const FAR = 260;

const rnd = (k = 1) => (Math.random() * 2 - 1) * k;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const ramp = (v: number, a: number, b: number) => clamp01((v - a) / (b - a));

interface Car {
  id: number;
  slot: number;
  view: FxView;
  frame: FxFrame;
  built: BuiltCar | null;
  def: CarDef | null;
  body: Body | null;
  fit: TyreFit | null;
  looks: TyreLook[];
  /** Position, velocity, axes, as of this frame. */
  p: THREE.Vector3;
  v: THREE.Vector3;
  pv: THREE.Vector3;
  q: THREE.Quaternion;
  fwd: THREE.Vector3;
  left: THREE.Vector3;
  up: THREE.Vector3;
  speed: number;
  /** Sideways slip (m/s). */
  slip: number;
  loc: Located;
  ground: number;
  water: number;
  onLand: boolean;
  gravel: boolean;
  near: boolean;
  first: boolean;
  /** Seconds before a jump in speed is taken for another crash. */
  /** Its race is over. */
  over: boolean;
  calm: number;
  seen: number;
  /** Fractions of a puff still owed: spray, mist, smoke, dust, stones, sparks, fire. */
  owe: Float32Array;
  /** How thick its spray is now, 0..1. */
  throw: number;
  /** Burning: seconds alight; out for good; seconds since. */
  alight: number;
  out: boolean;
  foam: number;
  spot: number;
  slid: number;
  half: number;
  long: number;
  groundY: number;
  /** Seconds it has stood, too broken to go on. */
  still: number;
}

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3(), _q = new THREE.Quaternion();

/**
 * Everything you see of crashes, fire, tyres and rain in a circuit race. It is told where each car is and what
 * state it is in (`car`, the same few numbers for the player, bots and people online) and draws the rest:
 * about eight draw calls however many cars there are.
 */
export class RaceFx {
  readonly air = new RaceAir();
  private sparks = new Sparks();
  private shards = new Shards();
  private marks = new Marks();
  private tyres = new TyreSet(CARS * 4);
  private loose: Loose;
  private drivers: Drivers;
  private lie: Lie;
  private root = new THREE.Group();
  private cars = new Map<number, Car>();
  private slots = new Array<boolean>(CARS).fill(false);
  private track: Track | null;
  private clock = 0;
  private dt = 1 / 60;
  private eye = new THREE.Vector3();
  private look = new THREE.Vector3(0, 0, 1);
  private mist = 0;
  private lens = 0;
  private calmCam = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  private bends: Body[] = [];
  private w: TrackWeather | null = null;

  constructor(private game: Game, circuit: { track?: Track } | null) {
    this.track = circuit?.track ?? null;
    const sim = game.sim, track = this.track;
    this.lie = {
      ground: (x, z, y) => {
        if (track) return track.height(x, z);
        const t = sim.raycast(x, y + 1.5, z, 0, -1, 0, 30);
        return t < 0 ? -999 : y + 1.5 - t;
      },
      ray: (ox, oy, oz, dx, dy, dz, max, n) => sim.raycast(ox, oy, oz, dx, dy, dz, max, n),
    };
    this.loose = new Loose(this.lie);
    this.loose.onHit = (x, y, z, v) => {
      if (v > 4) this.sparks.burst(8, x, y, z, 0, 1, 0, 3, 3, 0, y - 0.02);
    };
    this.drivers = new Drivers(this.lie.ground);
    this.root.name = 'race-fx';
    this.root.add(this.sparks.mesh, this.shards.mesh, this.marks.mesh, this.tyres.mesh, this.drivers.mesh, this.loose.root);
    game.scene.add(this.root);
    // (The city's own marks would lie under these.)
    game.skid.mesh.visible = false;
    game.post.setMist(this.air);
  }

  /** Fewer, larger puffs on low settings. */
  private get rate() {
    const q = this.game.settings.quality;
    return q === 'low' ? 0.42 : q === 'medium' ? 0.65 : 1;
  }

  /** Every car, every frame, before `update`: the player's too. */
  car(id: number, view: FxView, frame: FxFrame, w: TrackWeather) {
    let c = this.cars.get(id);
    if (!c) {
      const slot = this.slots.indexOf(false);
      if (slot < 0) return;
      this.slots[slot] = true;
      c = {
        id, slot, view, frame, built: null, def: null, body: null, fit: null, looks: [newTyre(), newTyre(), newTyre(), newTyre()], p: new THREE.Vector3(), v: new THREE.Vector3(), pv: new THREE.Vector3(),
        q: new THREE.Quaternion(), fwd: new THREE.Vector3(0, 0, 1), left: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 1, 0), speed: 0, slip: 0, loc: { s: 0, d: 0, on: 'track' }, ground: 0, water: 0, onLand: false,
        gravel: false, near: true, first: true, calm: 0.5, seen: 0, owe: new Float32Array(8), over: false, throw: 0, alight: 0, out: false, foam: 0, spot: 0, slid: 0, half: 0.9, long: 2.2, groundY: -0.45, still: 0,
      };
      this.cars.set(id, c);
    }
    c.view = view;
    c.frame = frame;
    if ((view.car ?? null) !== c.built) this.dress(c, view.car ?? null);
    this.follow(c, frame, w);
  }

  /** A body (again, or another: the full model has loaded): its tyres are taken over and its paint made ready. */
  private dress(c: Car, car: BuiltCar | null) {
    c.built = car;
    c.body = null;
    c.fit = null;
    for (let i = 0; i < 4; i++) this.tyres.put(c.slot * 4 + i, null);
    if (!car) return;
    const def = (c.def = (car.root.userData.def as CarDef | undefined) ?? null);
    c.groundY = car.groundY;
    if (def) {
      c.half = def.width / 2;
      c.long = def.length / 2;
      c.body = new Body(car, def.id, def.style, def.width, def.height, def.length);
    }
    c.fit = measureTyres(car);
    if (c.fit) for (const o of c.fit.hide) o.visible = false;
    // Parts it had lost already.
    c.over = false;
  }

  private follow(c: Car, f: FxFrame, w: TrackWeather) {
    c.p.set(f.x, f.y, f.z);
    c.pv.copy(c.v);
    c.v.set(f.vx, f.vy, f.vz);
    c.q.set(f.qx, f.qy, f.qz, f.qw);
    c.fwd.set(0, 0, 1).applyQuaternion(c.q);
    c.left.set(1, 0, 0).applyQuaternion(c.q);
    c.up.set(0, 1, 0).applyQuaternion(c.q);
    c.speed = Math.hypot(f.vx, f.vz);
    c.slip = c.v.dot(c.left);
    if (c.view.root === this.game.car.root) {
      own.hurt = f.damage?.rear ?? 0;
      own.slot = c.slot;
      // Dust settles on the glass off the road, and the wind or the rain takes it off again.
      own.dirt = clamp01(own.dirt + this.dt * (c.onLand ? Math.min(1, c.speed / 15) * (1 - w.rain) * 0.5 : -0.02 - w.rain * 0.3));
    }
    c.near = c.p.distanceToSquared(this.eye) < FAR * FAR || c.first;
    if (this.track) {
      this.track.locate(f.x, f.z, c.first ? undefined : c.loc.s, c.loc);
      c.ground = this.track.height(f.x, f.z, c.loc.s);
      const on = c.loc.on, off = Math.abs(c.loc.d - this.track.line(c.loc.s, LINE).d);
      c.gravel = on === 'gravel';
      c.onLand = on === 'grass' || c.gravel;
      // Dry line, wet edges.
      c.water = on === 'track' || on === 'kerb' ? w.line + (w.water - w.line) * ramp(off, 1.6, 3.4) : w.water;
    } else {
      c.ground = f.y + c.groundY;
      c.water = w.line;
      c.onLand = c.gravel = false;
    }
    // What came off.
    const lost = f.lost, body = c.body;
    if (body) for (const bit of PARTS) if (lost & bit && !(body.gone & bit)) this.part(c.id, bit, c.v);
    // A jump in speed that no brake or engine makes: a crash nobody has told of (people online).
    c.calm -= this.dt;
    if (!c.first && c.calm <= 0) {
      _a.copy(c.v).sub(c.pv);
      const jump = _a.length();
      if (jump > 4 + 70 * this.dt && jump < 90) {
        _a.divideScalar(jump);
        _b.copy(c.p).addScaledVector(c.fwd, -Math.sign(_a.dot(c.fwd)) * c.long * Math.min(1, Math.abs(_a.dot(c.fwd)) * 1.4)).addScaledVector(c.left, -Math.sign(_a.dot(c.left)) * c.half * Math.min(1, Math.abs(_a.dot(c.left)) * 1.4));
        this.crash(_b, jump, _a, c.id);
      }
    }
    c.first = false;
    c.seen = this.clock;
  }

  /** A hit at `at` (world), how hard (m/s) and which way it pushed (world, unit). `id`: whose body gives way. */
  crash(at: THREE.Vector3Like, dv: number, dir: THREE.Vector3Like, id?: number) {
    const c = id === undefined ? undefined : this.cars.get(id), g = c?.ground ?? this.lie.ground(at.x, at.z, at.y), n = this.rate;
    let col = GREY;
    const vx = c ? c.v.x : 0, vz = c ? c.v.z : 0;
    if (c) {
      c.calm = 0.25;
      col = c.built?.paint.color ?? GREY;
      if (c.body) {
        // Into the car's own space; the blow lands on its outside.
        _q.copy(c.q).invert();
        _c.set(at.x, at.y, at.z).sub(c.p).applyQuaternion(_q);
        _d.set(dir.x, 0, dir.z).normalize().applyQuaternion(_q);
        _c.x = Math.max(-c.half, Math.min(c.half, _c.x));
        _c.z = Math.max(-c.long, Math.min(c.long, _c.z));
        const y = Math.max(0.3, Math.min(1.1, _c.y - c.groundY));
        // From the side where it was struck: pushed out to the skin along the blow.
        const kx = Math.abs(_d.x) > 0.05 ? (-Math.sign(_d.x) * c.half - _c.x) / -_d.x : 9, kz = Math.abs(_d.z) > 0.05 ? (-Math.sign(_d.z) * c.long - _c.z) / -_d.z : 9, k = Math.max(0, Math.min(Math.abs(kx), Math.abs(kz)));
        _c.x -= _d.x * k;
        _c.z -= _d.z * k;
        c.body.hit(_c.x, y, _c.z, _d.x, 0, _d.z, dv);
        if (!this.bends.includes(c.body)) this.bends.push(c.body);
        if (Math.abs(_d.x) > 0.5) c.body.scrape(_d.x < 0 ? 1 : -1, y, _c.z, 0.7 + dv * 0.08, Math.min(0.9, 0.3 + dv * 0.05));
      }
    }
    if (dv < 1.5) return;
    const x = at.x, y = Math.max(g + 0.25, at.y), z = at.z, out = Math.min(14, 2 + dv * 0.45), f1 = c?.def?.id === 'f1';
    // Flakes of paint, splinters of plastic or carbon, glass, then dust and smoke knocked out of it.
    const bits = Math.min(70, dv * (f1 ? 5 : 3)) * n;
    for (let i = 0; i < bits; i++) {
      const dark = Math.random() < (f1 ? 0.75 : 0.5), sz = 0.012 + Math.random() ** 4 * (f1 ? 0.26 : 0.16);
      this.shards.add(x + rnd(0.4), y + rnd(0.25), z + rnd(0.4), vx * 0.55 + dir.x * rnd(2) + rnd(out * 0.6), 1 + Math.random() * out * 0.55, vz * 0.55 + rnd(out * 0.6), sz * (0.4 + Math.random() * 0.6), sz * 0.12, sz,
        dark ? 0.012 : col.r, dark ? 0.012 : col.g, dark ? 0.013 : col.b, g, 26 + Math.random() * 14, 0.3, dark ? 0.35 : 0.4);
    }
    if (dv > 7 && !f1) for (let i = 0; i < Math.min(60, dv * 2.2) * n; i++) {
      const sz = 0.007 + Math.random() * 0.012;
      this.shards.add(x + rnd(0.6), y + Math.random() * 0.5, z + rnd(0.6), vx * 0.5 + rnd(out * 0.5), 1 + Math.random() * 4, vz * 0.5 + rnd(out * 0.5), sz, sz * 0.7, sz, 0.42, 0.52, 0.5, g, 22, 0.25, 0.05);
    }
    if (dv > 3) this.sparks.burst(Math.min(90, dv * 4) * n, x, y, z, vx * 0.6, 0, vz * 0.6, out * 0.5, 4, 0.15, g, 0.4);
    if (dv > 4) for (let i = 0; i < Math.min(12, 2 + dv * 0.4) * n; i++) {
      const s = 0.5 + Math.random() * 0.6;
      this.air.add(Puff.Smoke, x + rnd(0.5), y + rnd(0.3), z + rnd(0.5), vx * 0.35 + rnd(3), 0.6 + Math.random() * 2, vz * 0.35 + rnd(3), 1.1 + Math.random() * 1.6, s, s * 5, 0.4, 0.38, 0.35, 0.42, 1.8, 0.1, g);
    }
  }

  /** A part (PART bit) flies off a car, with this velocity (world, m/s). */
  part(id: number, bit: number, v: THREE.Vector3Like) {
    const c = this.cars.get(id);
    if (!c?.body) return;
    const geo = c.body.take(bit, _c);
    if (!geo) return;
    if (c.near) {
      const m = geo.attributes.position.count, side = bit === PART.doorL || bit === PART.mirrorL ? 1 : bit === PART.doorR || bit === PART.mirrorR ? -1 : 0, sp = Math.hypot(v.x, v.z);
      _c.applyQuaternion(c.q).add(c.p);
      _d.set(v.x * 0.72 + rnd(1.5), v.y + 1.2 + Math.random() * 2 + sp * 0.045, v.z * 0.72 + rnd(1.5)).addScaledVector(c.left, side * (2 + Math.random() * 3));
      if (bit === PART.bonnet) _d.y += 2.5 + sp * 0.06;
      this.loose.add(geo, _c, c.q, _d, 3 + sp * 0.09);
      for (let i = 0; i < Math.min(14, 4 + m / 300) * this.rate; i++) {
        const sz = 0.02 + Math.random() * 0.07;
        this.shards.add(_c.x + rnd(0.3), _c.y, _c.z + rnd(0.3), v.x * 0.6 + rnd(3), 1 + Math.random() * 4, v.z * 0.6 + rnd(3), sz, sz * 0.15, sz * 1.6, 0.012, 0.012, 0.013, c.ground, 30, 0.3, 0.4);
      }
    } else geo.dispose();
  }

  /** Where wheel `i` stands on the road. */
  private wheelPoint(c: Car, i: number, out: THREE.Vector3) {
    const b = c.built, pv = b?.pivots[i];
    // (Bikes: both of a pair of places are the one wheel.)
    const x = pv ? (c.fit && Math.abs(c.fit.mid[i]) > 0.02 ? pv.position.x + c.fit.mid[i] : pv.position.x) : (i % 2 ? -0.8 : 0.8) * c.half, z = pv ? pv.position.z : (i < 2 ? 0.6 : -0.6) * c.long;
    out.copy(c.p).addScaledVector(c.left, x).addScaledVector(c.fwd, z).addScaledVector(c.up, c.groundY);
    return out;
  }

  fire(id: number, on: boolean) {
    const c = this.cars.get(id);
    if (!c) return;
    if (on) c.out = false;
    else if (c.alight > 0) c.out = true;
    c.alight = on ? Math.max(c.alight, 0.01) : c.alight;
  }

  /** This car's race is over: once it stands, its driver climbs out. */
  over(id: number) {
    const c = this.cars.get(id);
    if (c) c.over = true;
  }

  /** The driver climbs out, unhurt, and jogs to the barrier. */
  private escape(id: number) {
    const c = this.cars.get(id);
    if (!c || this.drivers.has(id) || c.def?.style === 'bike') return;
    // To the side with the nearer barrier, away from the road.
    const t = this.track, side = t ? Math.sign(c.loc.d) || 1 : 1, p = t?.at(c.loc.s);
    let dx = c.left.x, dz = c.left.z, far = 8;
    if (t && p) {
      dx = p.dz * side;
      dz = -p.dx * side;
      far = Math.max(2, Math.min(40, t.wall(c.loc.s, side as 1 | -1) - Math.abs(c.loc.d) - 1.5));
    }
    const l = Math.hypot(dx, dz) || 1, k = Math.abs((c.left.x * dx + c.left.z * dz) / l) * c.half + 0.35;
    c.body?.leave();
    this.drivers.add(id, c.p.x + (dx / l) * k, c.ground + 0.1, c.p.z + (dz / l) * k, dx / l, dz / l, far, c.built?.paint.color ?? GREY);
  }

  /** Back to factory: new race, repaired in the pits. */
  repair(id: number) {
    const c = this.cars.get(id);
    if (!c) return;
    c.body?.repair();
    c.over = false;
    c.alight = c.foam = c.spot = 0;
    c.out = false;
    c.calm = 0.5;
    c.still = 0;
    this.drivers.remove(id);
    for (const l of c.looks) l.spot = l.blister = 0;
  }

  /** The car left the race: forget it. */
  drop(id: number) {
    const c = this.cars.get(id);
    if (!c) return;
    this.release(c);
    this.cars.delete(id);
  }

  private release(c: Car) {
    this.drivers.remove(c.id);
    for (let i = 0; i < 4; i++) {
      this.tyres.put(c.slot * 4 + i, null);
      this.marks.lift(c.slot * 4 + i);
    }
    this.air.glow(c.slot * 2, 0, 0, 0, 0, 0, 0, 0, 0);
    this.air.glow(c.slot * 2 + 1, 0, 0, 0, 0, 0, 0, 0, 0);
    c.body?.repair();
    if (c.fit) for (const o of c.fit.hide) o.visible = true;
    this.slots[c.slot] = false;
  }

  update(dt: number, camera: THREE.Camera, w: TrackWeather) {
    this.dt = Math.max(1e-3, Math.min(0.1, dt || 0.016));
    this.w = w;
    if (dt <= 0) return;
    this.clock += dt;
    this.eye.setFromMatrixPosition(camera.matrixWorld);
    this.look.set(0, 0, -1).transformDirection(camera.matrixWorld);
    const env = this.game.env, u = this.air.u;
    // Light on the air: from the sky all round, and the sun through it.
    u.sky.value.copy(env.hemi.color).multiplyScalar(env.hemi.intensity * 0.3);
    u.sun.value.copy(env.sun.color).multiplyScalar(env.sun.intensity * 0.2);
    u.sunDir.value.copy(env.sun.position).sub(env.sun.target.position).normalize();
    // The wind goes round the compass once in a few minutes.
    const wa = 0.7 + this.clock * 0.02;
    u.wind.value.set(Math.sin(wa) * w.wind, 0, Math.cos(wa) * w.wind);
    this.air.tick(dt);
    this.sparks.tick(dt);
    this.shards.tick(dt);
    let mist = 0, lens = 0, own: Car | null = null, nearest = 1e9, buzz = 0;
    for (const c of this.cars.values()) {
      if (this.clock - c.seen > 1.5) {
        this.drop(c.id);
        continue;
      }
      const dist = c.p.distanceTo(this.eye);
      if (dist < nearest) (nearest = dist), (own = c);
      this.wheels(c, dt, dist);
      this.burn(c, dt);
      c.still = c.over && c.speed < 0.6 ? c.still + dt : 0;
      if (c.still > 3) this.escape(c.id);
      if (c.near) this.throwUp(c, dt, dist, w);
      else c.throw = 0;
    }
    // Following in someone's spray: the air itself goes grey (far cheaper, and denser, than any number of puffs), and it lands on the lens.
    if (own) for (const c of this.cars.values()) {
      if (c === own || c.throw < 0.03) continue;
      _a.copy(c.p).sub(this.eye);
      const d = _a.length(), ahead = d > 0.1 ? _a.dot(this.look) / d : 0;
      if (ahead < 0.35 || d > 110) continue;
      const k = c.throw * ramp(ahead, 0.35, 0.92);
      mist = 1 - (1 - mist) * (1 - k * 0.78 * ramp(d, 120, 14));
      lens = 1 - (1 - lens) * (1 - k * 0.8 * ramp(d, 42, 6));
    }
    if (own && own.throw > 0.03) mist = 1 - (1 - mist) * (1 - own.throw * 0.12);
    this.mist += (mist - this.mist) * Math.min(1, dt * 1.6);
    this.lens += (lens - this.lens) * Math.min(1, dt * (lens > this.lens ? 2.5 : 0.7));
    env.mist = this.mist;
    env.lensExtra = this.lens;
    const rig = this.game.rig;
    env.openSeat = rig.inside && !this.game.car.seat?.screen;
    if (own && !this.calmCam && nearest < 14) {
      // The road coming through at speed; kerbs; the thump of air as another car goes by.
      if (own.loc.on === 'kerb' && own.speed > 8) buzz = 0.07;
      buzz = Math.max(buzz, ramp(own.speed, 45, 100) * 0.028, own.onLand ? ramp(own.speed, 4, 30) * 0.09 : 0);
      for (const c of this.cars.values()) {
        if (c === own) continue;
        const d = c.p.distanceTo(own.p), rel = _a.copy(c.v).sub(own.v).length();
        if (d < 5) buzz = Math.max(buzz, ramp(rel, 12, 50) * (1 - d / 5) * 0.14);
      }
      if (rig.shake < buzz) rig.shake = buzz;
    }
    // Bodies still crumpling: a millisecond and a half a frame between them.
    if (this.bends.length && !this.bends[0].work(1.5)) this.bends.shift();
    this.loose.update(dt);
    this.drivers.update(dt);
    u.lamps.value = env.lampsOn ? 1 : 0;
    if (own) {
      u.lamp.value.copy(own.p).addScaledVector(own.fwd, own.long);
      u.lampDir.value.copy(own.fwd);
    }
    this.air.flush();
    this.sparks.flush();
    this.shards.flush();
    this.marks.flush();
  }

  /** Tyres: worn, blistered, smoking; and what they leave on the road. */
  private wheels(c: Car, dt: number, dist: number) {
    const f = c.frame, fit = c.fit, locked = !!(f.fx & FX.locked) && c.speed > 3, slide = Math.abs(c.slip) > 3.2 && c.speed > 5;
    // A locked wheel stands on one spot: it wears flat there.
    if (locked && !c.onLand && c.water < 0.4) c.spot = Math.min(1, c.spot + dt * c.speed * 0.012);
    const shown = !c.built || c.built.root.visible;
    for (let i = 0; i < 4; i++) {
      if (fit && !fit.has[i]) continue;
      const L = c.looks[i];
      L.kind = Math.max(0, Math.min(4, f.tyre));
      L.wear = f.wear ? f.wear[i] : L.wear;
      const hot = f.heat ? f.heat[i] : 90;
      L.blister = clamp01(Math.max(L.blister, ramp(hot, 118, 150) * L.wear * 1.6));
      L.spot = i < 2 ? c.spot : c.spot * 0.3;
      L.blur = rollBlur(f.omega ? f.omega[i] : locked && i < 2 ? 0 : c.speed / (fit?.r ?? 0.33));
      const box = c.view.wheels[i], away = ((f.crewed ?? 0) >> i) & 1;
      // In the crew's hands (they draw it).
      if (box) box.scale.setScalar(away ? 1e-4 : 1);
      if (fit && box) {
        L.gap = fit.r - 0.006 - 0.012 * (fit.r - fit.rim);
        // (Far off the car is a simple body with wheels of its own: these go just over them, so that one can tell the compounds.)
        const grow = shown ? 1 : 1.03;
        if (grow !== 1) (FIT.r = fit.r * grow), (FIT.rim = fit.rim), (FIT.half[i] = fit.half[i] + 0.02), (FIT.mid[i] = fit.mid[i]), (FIT.out[i] = fit.out[i]), (FIT.round = fit.round);
        this.tyres.put(c.slot * 4 + i, dist < 170 ? box : null, shown ? fit : FIT, i, L);
      }
      if (!c.near) {
        this.marks.lift(c.slot * 4 + i);
        continue;
      }
      // Marks on the road and in the grass, and the smoke of tortured rubber.
      const lock = locked && (i < 2 || c.def?.style === 'bike'), rub = c.onLand || c.water > 0.5 ? 0 : Math.max(lock ? 0.8 : 0, slide ? ramp(Math.abs(c.slip), 3.2, 9) * (i < 2 ? 0.55 : 0.85) : 0);
      const earth = c.onLand && c.speed > 2 ? 0.75 : 0, k = Math.max(rub, earth);
      if (k > 0.05) {
        this.wheelPoint(c, i, _a);
        const y = (this.track ? this.track.height(_a.x, _a.z, c.loc.s) : c.ground) + 0.012;
        this.marks.lay(c.slot * 4 + i, _a.x, y, _a.z, k, (fit?.half[i] ?? 0.11) * 0.92, earth ? 1 : 0);
        const smoke = rub > 0.3 ? rub * ramp(c.speed, 4, 26) : 0;
        if (smoke > 0) {
          const n = this.due(c, 2, smoke * 26 * this.rate * dt);
          for (let m = 0; m < n; m++) {
            const t = Math.random() * dt, sz = 0.28 + Math.random() * 0.2;
            this.air.add(Puff.Smoke, _a.x - c.v.x * t + rnd(0.08), y + 0.08, _a.z - c.v.z * t + rnd(0.08), c.v.x * 0.38 + rnd(1.2), 0.5 + Math.random() * 1.1, c.v.z * 0.38 + rnd(1.2), 1.3 + Math.random() * 1.6, sz, 2 + smoke * 3 + Math.random(), 0.78, 0.79, 0.82, 0.3 + smoke * 0.28, 1.7, 0.25, y);
          }
        }
      } else this.marks.lift(c.slot * 4 + i);
    }
  }

  /** Whole ones due now of something that comes at so many a second. */
  private due(c: Car, k: number, n: number) {
    const o = c.owe[k] + n, whole = Math.floor(o);
    c.owe[k] = o - whole;
    return Math.min(whole, 14);
  }

  /** Spray, dust, stones, floor sparks, rain light. */
  private throwUp(c: Car, dt: number, dist: number, w: TrackWeather) {
    const f = c.frame, v = c.speed, id = c.def?.id, style = c.def?.style, f1 = id === 'f1', bike = style === 'bike', thin = dist > 90 ? 0.5 : dist > 45 && c.water > 0.3 ? 0.65 : 1, rate = this.rate * thin, g = c.ground;
    // ---- Water ----
    // Grows with speed squared to begin with, and with the depth until the grooves are full; wets fling more of it than slicks do.
    const film = 1 - Math.exp(-c.water / 0.55), kind = f.tyre >= 4 ? 1.12 : f.tyre === 3 ? 1 : 0.85;
    const T = c.onLand ? 0 : film * kind * ramp(v, 7, 62) ** 1.25;
    c.throw += (Math.min(1, T * (f1 ? 1.25 : bike ? 0.3 : 0.95)) - c.throw) * Math.min(1, dt * 4);
    if (T > 0.02) {
      const wide = bike ? 0.12 : c.half * 0.8, big = f1 ? 1.25 : bike ? 0.5 : 1, back = c.long * 0.92;
      // The plume behind: hardly wider than the car, drawn up by the wing and the low pressure behind it, then hanging there.
      let n = this.due(c, 0, dt * (14 + T * 62) * (bike ? 0.6 : 1) * rate);
      const grow = 1 / Math.sqrt(rate);
      while (n-- > 0) {
        const t = Math.random() * dt, s0 = (0.9 + Math.random() * 0.6) * big * grow, up = f1 ? 3.2 + v * 0.055 : 1.6 + v * 0.035, side = rnd(wide);
        this.air.add(Puff.Spray, c.p.x - c.fwd.x * back - c.v.x * t + c.left.x * side, g + 0.25 + Math.random() * 0.5, c.p.z - c.fwd.z * back - c.v.z * t + c.left.z * side,
          c.v.x * 0.58 + c.left.x * side * 1.1 + rnd(1), up * (0.5 + Math.random() * 0.75), c.v.z * 0.58 + c.left.z * side * 1.1 + rnd(1), 1.3 + Math.random() * 1.5, s0, (3.6 + Math.random() * 2.6 + T * 2.4) * big * grow,
          0.66, 0.69, 0.73, Math.min(0.5, 0.08 + T * 0.36), 1.5, -0.5, g);
      }
      // Off each tyre: a sheet thrown back and out, close to the road, and the rooster tail straight up behind it.
      if (dist < 90) {
        n = this.due(c, 1, dt * (30 + T * 80) * (bike ? 0.5 : 1) * rate);
        while (n-- > 0) {
          const i = Math.random() < 0.4 ? (Math.random() < 0.5 ? 0 : 1) : Math.random() < 0.5 ? 2 : 3;
          if (c.fit && !c.fit.has[i]) continue;
          this.wheelPoint(c, i, _a);
          const t = Math.random() * dt, sd = i % 2 ? -1 : 1, tail = Math.random() < 0.55, o = bike ? rnd(1.2) : tail ? rnd(0.8) : sd * (1.2 + Math.random() * 3.4), k = tail ? 0.45 : 0.7;
          this.air.add(Puff.Water, _a.x - c.fwd.x * 0.25 - c.v.x * t, g + 0.08 + Math.random() * 0.15, _a.z - c.fwd.z * 0.25 - c.v.z * t, c.v.x * k + c.left.x * o, (tail ? 2.2 + v * 0.06 : 0.8 + v * 0.02) * (0.5 + Math.random()), c.v.z * k + c.left.z * o,
            0.25 + Math.random() * 0.4, 0.2, (0.8 + T * 1) * (tail ? 1.2 : 1), 0.8, 0.83, 0.86, 0.2 + T * 0.3, 2.2, -5, g);
        }
      }
      // Through deep water: a curtain to both sides.
      if (c.water > 1.8 && v > 10 && dist < 80) {
        n = this.due(c, 6, dt * 30 * ramp(c.water, 1.8, 3.4) * rate);
        while (n-- > 0) {
          const sd = Math.random() < 0.5 ? -1 : 1;
          this.wheelPoint(c, sd > 0 ? 0 : 1, _a);
          this.air.add(Puff.Water, _a.x + c.left.x * sd * 0.15, g + 0.05, _a.z + c.left.z * sd * 0.15, c.v.x * 0.75 + c.left.x * sd * (3 + v * 0.09), 1.6 + Math.random() * v * 0.05, c.v.z * 0.75 + c.left.z * sd * (3 + v * 0.09), 0.5 + Math.random() * 0.3, 0.2, 1.8, 0.85, 0.87, 0.9, 0.5, 1.6, -7, g);
        }
      }
    }
    // ---- Marbles: crumbs of rubber worn off in the corners, left lying outside the line ----
    if (!c.onLand && T <= 0.02 && v > 18 && Math.abs(c.slip) > 1.1 && dist < 70 && !bike) {
      let n = this.due(c, 4, dt * 9 * rate);
      while (n-- > 0) {
        const sz = 0.008 + Math.random() * 0.02;
        this.wheelPoint(c, Math.floor(Math.random() * 4), _a);
        this.shards.add(_a.x, g + 0.03, _a.z, c.v.x * 0.25 - c.left.x * Math.sign(c.slip) * -2 + rnd(2), 0.5 + Math.random() * 1.5, c.v.z * 0.25 - c.left.z * Math.sign(c.slip) * -2 + rnd(2), sz * 0.6, sz * 0.5, sz * 1.8, 0.014, 0.014, 0.014, g, 60, 0.3, 0.95);
      }
    }
    // ---- Off the road ----
    if (c.onLand && v > 3) {
      const k = ramp(v, 3, 35), wet = clamp01(c.water / 0.6), slew = 1 + Math.min(1.5, Math.abs(c.slip) * 0.12);
      let n = this.due(c, 3, dt * (6 + 34 * k) * slew * (1 - wet * 0.75) * rate);
      while (n-- > 0) {
        const i = Math.floor(Math.random() * 4);
        if (c.fit && !c.fit.has[i]) continue;
        this.wheelPoint(c, i, _a);
        const pale = c.gravel ? 1 : 0.72;
        this.air.add(Puff.Smoke, _a.x + rnd(0.2), g + 0.15, _a.z + rnd(0.2), c.v.x * 0.35 + rnd(1.6), 0.7 + Math.random() * (1 + v * 0.05), c.v.z * 0.35 + rnd(1.6), 1.6 + Math.random() * 2.4, 0.5, 3 + k * 4, 0.52 * pale, 0.43 * pale, 0.32 * pale, 0.2 + 0.32 * k, 1.5, 0.05, g);
      }
      n = this.due(c, 4, dt * (c.gravel ? 85 : 22) * k * slew * rate);
      while (n-- > 0) {
        const i = Math.floor(Math.random() * 4), sz = c.gravel ? 0.012 + Math.random() * 0.03 : 0.02 + Math.random() * 0.07;
        if (c.fit && !c.fit.has[i]) continue;
        this.wheelPoint(c, i, _a);
        const m = 0.7 + Math.random() * 0.6;
        if (c.gravel) this.shards.add(_a.x, g + 0.06, _a.z, c.v.x * 0.45 + rnd(2 + v * 0.1), 1.5 + Math.random() * (1.5 + v * 0.13), c.v.z * 0.45 + rnd(2 + v * 0.1), sz, sz * 0.8, sz, 0.36 * m, 0.32 * m, 0.26 * m, g, 7, 0.35, 0.95);
        else this.shards.add(_a.x, g + 0.06, _a.z, c.v.x * 0.45 + rnd(2), 1.5 + Math.random() * (1 + v * 0.1), c.v.z * 0.45 + rnd(2), sz, sz * 0.6, sz * 1.4, Math.random() < 0.5 ? 0.07 : 0.045, Math.random() < 0.5 ? 0.075 : 0.035, 0.018, g, 9, 0.15, 0.95);
      }
    }
    // ---- Sparks: metal on the road ----
    let sp = f.fx & FX.sparks ? 1 : 0;
    // An F1 car's skid blocks touch down at full speed, at the same bumps every lap.
    if (f1 && !sp && v > 66 && c.water < 0.3 && !c.onLand && (c.loc.s * 0.731) % 97 < 9) sp = 0.55;
    if (sp && v > 4) {
      const n = this.due(c, 5, dt * (f1 ? 240 : 90) * sp * this.rate);
      if (n) this.sparks.burst(n, c.p.x - c.fwd.x * (f1 ? 0.4 : c.long * 0.5), g + 0.02, c.p.z - c.fwd.z * (f1 ? 0.4 : c.long * 0.5), c.v.x * 0.62, 0.4, c.v.z * 0.62, 1.5 + v * 0.02, 1.6 + v * 0.03, f1 ? 1 : 0.1, g, f1 ? 0.25 : c.half * 0.7);
    }
    // ---- The red light every racing car has at the back in the rain ----
    const lit = f.fx & FX.rainLight && (this.clock * 4) % 1 < 0.55;
    const y = f1 ? 0.32 : 0.85, back = c.body?.tail ?? c.long;
    this.air.glow(c.slot * 2, c.p.x - c.fwd.x * (back + 0.03), g + y, c.p.z - c.fwd.z * (back + 0.03), 0.26 + w.rain * 0.18 + dist * 0.006, 7, 0.16, 0.07, lit ? 0.6 : 0);
  }

  /** An engine that smokes, then burns; and is put out. */
  private burn(c: Car, dt: number) {
    const f = c.frame, on = !!(f.fx & FX.fire), body = c.body, rain = this.w?.rain ?? 0, g = c.ground, f1 = c.def?.id === 'f1';
    if (on && !c.out) c.alight += dt;
    else if (!on && c.alight > 0 && !c.out) c.out = true;
    // Marshals are there within half a minute; heavy rain does it sooner.
    if (!c.out && c.alight > 24 - rain * 9) {
      c.out = true;
      c.foam = 4;
    }
    if (c.out && !on) c.alight = Math.max(0, c.alight - dt * 2);
    // Where the engine is: in front, or behind the driver.
    const at = f1 || c.def?.style === 'super' || c.def?.style === 'bike' || c.def?.style === 'auto' ? -0.45 : 0.62;
    _a.copy(c.p).addScaledVector(c.fwd, c.long * at).addScaledVector(c.up, c.groundY + Math.min(0.9, (c.def?.height ?? 1.4) * 0.55));
    const burning = on && !c.out, size = burning ? ramp(c.alight, 0, 11) : 0;
    if (body && burning) body.soot.value = Math.min(1, body.soot.value + dt * 0.055 * (0.4 + size));
    const near = c.near;
    if (!near) return void this.air.glow(c.slot * 2 + 1, 0, 0, 0, 0, 0, 0, 0, 0);
    if (burning) {
      const wind = c.v, wide = (0.35 + size * 0.75) * c.half, len = (0.25 + size * 0.45) * c.long, still = 1 - ramp(c.speed, 2, 30);
      let n = this.due(c, 6, dt * (20 + 26 * size) * this.rate);
      while (n-- > 0) {
        const x = rnd(wide), z = rnd(len), s = (0.32 + Math.random() * 0.3) * (0.7 + size * 0.9);
        this.air.add(Puff.Flame, _a.x + c.left.x * x + c.fwd.x * z, _a.y - 0.15 + Math.random() * 0.25, _a.z + c.left.z * x + c.fwd.z * z, wind.x * 0.45 + rnd(0.5), 1 + Math.random() * 1.5 + size, wind.z * 0.45 + rnd(0.5),
          0.55 + Math.random() * 0.5 + size * 0.25, s, s * 1.9, 0.02, 0.018, 0.017, 0.85, 1.4, 5.5, g, 1.15 + Math.random() * 0.35);
      }
      // Rubber, oil and plastic: thick black smoke that leans over in the wind.
      n = this.due(c, 7, dt * (8 + 17 * size) * this.rate);
      while (n-- > 0) {
        const s = (0.7 + Math.random() * 0.5) * (0.6 + size);
        this.air.add(Puff.Smoke, _a.x + rnd(wide), _a.y + 0.7 + size, _a.z + rnd(len), wind.x * 0.4 + rnd(0.7), 2.4 + Math.random() * 1.5, wind.z * 0.4 + rnd(0.7), 4.5 + Math.random() * 3.5, s, s * (5 + still * 2.5), 0.02, 0.019, 0.019, 0.72, 0.9, 1.7 + size, g, Math.random() < 0.2 ? 0.5 : 0);
      }
      const fl = 0.75 + 0.15 * Math.sin(this.clock * 23 + c.slot) + 0.1 * Math.sin(this.clock * 41.3);
      this.air.glow(c.slot * 2 + 1, _a.x, _a.y + 0.3, _a.z, (3 + size * 5) * (0.95 + fl * 0.08), 2.6, 0.85, 0.16, (0.12 + 0.2 * this.game.env.night) * fl * (0.4 + size * 0.6));
      return;
    }
    this.air.glow(c.slot * 2 + 1, 0, 0, 0, 0, 0, 0, 0, 0);
    if (c.foam > 0) {
      // Dry powder: a hard white jet that fills the air around the car.
      c.foam -= dt;
      const n = this.due(c, 6, dt * 40 * this.rate);
      for (let i = 0; i < n; i++) this.air.add(Puff.Smoke, _a.x + c.left.x * 2.4 + rnd(0.2), _a.y + 0.4, _a.z + c.left.z * 2.4 + rnd(0.2), -c.left.x * (6 + rnd(2)) + rnd(1.4), 0.2 + rnd(0.8), -c.left.z * (6 + rnd(2)) + rnd(1.4), 2 + Math.random() * 2.5, 0.25, 3.2 + Math.random() * 2, 0.92, 0.92, 0.9, 0.5, 1.8, 0, g);
    }
    // White steam or grey smoke: a hurt engine, or what is left of a fire.
    const wisp = f.fx & FX.smoke ? 1 : c.alight > 0 ? 0.6 : 0;
    if (wisp) {
      const n = this.due(c, 7, dt * 15 * wisp * this.rate), tone = c.alight > 0 || (body?.soot.value ?? 0) > 0.2 ? 0.16 : 0.6;
      for (let i = 0; i < n; i++) this.air.add(Puff.Smoke, _a.x + rnd(0.35), _a.y + 0.1, _a.z + rnd(0.35), c.v.x * 0.55 + rnd(0.4), 0.9 + Math.random(), c.v.z * 0.55 + rnd(0.4), 2 + Math.random() * 1.8, 0.3, 2.6 + Math.random() * 1.4, tone, tone, tone * 1.02, 0.4, 1.3, 1, g);
    }
  }

  /** Builds the shaders before lights out; wait for it behind the loading screen. */
  async warm() {
    // (The picture was put together anew for the air: it has to be drawn once before anything can be built for it.)
    for (let i = 0; i < 2; i++) await new Promise((r) => requestAnimationFrame(r));
    const g = new THREE.BufferGeometry(), speck = new THREE.Group();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0.001, 0, 0, 0, 0.001, 0], 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
    g.setAttribute('tint', new THREE.Float32BufferAttribute(new Array(12).fill(0.5), 4));
    g.setIndex([0, 1, 2]);
    const g2 = g.clone().deleteAttribute('tint');
    for (const [q, m] of [[g, looseMaterial()], [g2, crackedGlass()]] as const) {
      const o = new THREE.Mesh(q, m);
      o.castShadow = m === looseMaterial();
      o.receiveShadow = true;
      o.frustumCulled = false;
      speck.add(o);
    }
    speck.position.copy(this.game.camera.position);
    this.root.add(speck);
    this.air.flush(true);
    this.sparks.flush(true);
    this.shards.flush(true);
    const kinds = kindsIn([this.root, ...[...this.cars.values()].map((c) => c.view.root)]);
    await this.game.post.compile(() => wake(kinds));
    // A few frames with all of it in the picture, for what that leaves out (shadows, the picture of the air).
    for (let i = 0; i < 3; i++) {
      this.air.flush(true);
      this.sparks.flush(true);
      this.shards.flush(true);
      await new Promise((r) => requestAnimationFrame(r));
    }
    this.root.remove(speck);
    g.dispose();
    g2.dispose();
  }

  /** Numbers for tests. */
  get debug() {
    return { cars: this.cars, loose: this.loose, mist: this.mist, lens: this.lens };
  }

  dispose() {
    for (const c of this.cars.values()) this.release(c);
    this.cars.clear();
    this.loose.clear();
    const { env, post, skid, scene } = this.game;
    env.mist = env.lensExtra = 0;
    env.openSeat = false;
    post.setMist(null);
    skid.mesh.visible = true;
    scene.remove(this.root);
    this.air.dispose();
    this.sparks.dispose();
    this.shards.dispose();
    this.marks.dispose();
    this.drivers.dispose();
    this.tyres.dispose();
  }
}
const LINE = { d: 0, v: 0 }, GREY = new THREE.Color(0.2, 0.2, 0.21);
const FIT: TyreFit = { r: 0, rim: 0, half: [0, 0, 0, 0], has: [true, true, true, true], mid: [0, 0, 0, 0], out: [1, -1, 1, -1], round: 0, hide: [] };
