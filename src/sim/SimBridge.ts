import { getFile } from '../util/files.ts';
import wasmUrl from './generated/carwala_sim.wasm?url';
import type { RaceTune } from '../race/setup';
import { TYRES, type Damage, type TyreKind } from '../race/types';

/** Layout of the state buffer. Must match `mod idx` in crates/carwala-sim/src/sim.rs. */
export const S = {
  pos: 0,
  quat: 3,
  steer: 7,
  speed: 8,
  rpm: 9,
  gear: 10,
  throttle: 11,
  brake: 12,
  contacts: 13,
  tc: 14,
  abs: 15,
  esc: 16,
  bodySlip: 18,
  yawRate: 19,
  engineLoad: 20,
  shifting: 21,
  handbrake: 22,
  /** Collision Δv of the last step, m/s (0 when nothing was hit). */
  impact: 23,
  wheels: 24,
  wheelStride: 12,
} as const;

/** Per-wheel offsets from `S.wheels + i * S.wheelStride`. */
export const W = {
  susp: 0,
  spin: 1,
  omega: 2,
  load: 3,
  slipRatio: 4,
  slipAngle: 5,
  fx: 6,
  fy: 7,
  surface: 8,
  contact: 9,
  slipNorm: 10,
} as const;

/** Two- and three-wheelers: roll (rad, + = leaning right) and 0 riding, 1 fallen, 2 being picked up. */
export const RIDE = { lean: S.wheels + 11, down: S.wheels + S.wheelStride + 11 } as const;

export const STATE_LEN = S.wheels + 4 * S.wheelStride;
export const CAR_INFO_LEN = 17;

/**
 * Circuit racing's numbers (`sim.race`), kept in the same buffer after the city's. Must match `mod ridx` in
 * crates/carwala-sim/src/race.rs. The first 24 are per wheel, FL FR RL RR: `race[wheel * RACE.stride + RACE.wear]`.
 */
export const RACE = {
  stride: 6,
  /** 0 new .. 1 worn to the canvas. */
  wear: 0,
  /** Tread and body of the tyre, °C. */
  surface: 1,
  core: 2,
  /** Grip right now against a new warm medium in the dry (0..1.2). */
  grip: 4,
  /** Sliding work, 0..1 and over: smoke from about 0.35. */
  slipHeat: 5,
  fuel: 24,
  /** Aerodynamic drag and downforce now, N. */
  drag: 25,
  downforce: 26,
  pitLimiter: 27,
  /** Flat spots: how hard the car shakes now, 0..1. */
  shake: 28,
  /** Tyres riding on water, 0..1 (the worst wheel). */
  aqua: 29,
  /** Bodywork grinding along something: speed (m/s, 0 = not) and where (world). */
  scrape: 30,
  scrapeAt: 31,
  /** Last blow: strength (velocity change, m/s), where, which way it pushed the car (unit), what it was (−1 the world, −2 a tyre wall, else a car index). */
  hit: 34,
  hitAt: 35,
  hitDir: 38,
  hitBy: 41,
  /** Seconds the driver aids are still knocked out after a crash. */
  dazed: 50,
  /** Goes up by one with every new blow (see `hit`). */
  hits: 51,
  /** Per wheel: water thrown up, litres a second. */
  spray: 52,
  /** Share of standstill weight on the tyres right now (1 = no downforce, 0 = flying). */
  weight: 56,
  /** Cornering the tyres can hold right now, g, and the front tyres' best slip angle, rad. */
  hold: 57,
  peak: 58,
} as const;
export const RACE_LEN = 64;

/** Road surfaces (collider tags). Must match `enum Surface` in tire.rs. */
export const Surface = {
  Asphalt: 0,
  WetAsphalt: 1,
  Dirt: 2,
  BrokenRoad: 3,
  Kerb: 4,
  /** Circuit only: mown grass, and a gravel trap that drags a car to a stop. */
  Grass: 5,
  Gravel: 6,
  /** A wall of old tyres: bounces softly, and takes the worst out of a crash. */
  Tyres: 7,
} as const;
export type Surface = (typeof Surface)[keyof typeof Surface];

export const PRESETS = ['Arcade', 'Simulation', 'Drift'] as const;

export interface ParamInfo {
  index: number;
  key: string;
  label: string;
  group: string;
  min: number;
  max: number;
  step: number;
  /** "float", "bool", or a list of option labels. */
  kind: 'float' | 'bool' | string[];
}

interface SimExports {
  memory: WebAssembly.Memory;
  sim_init(dt: number): void;
  sim_state_len(): number;
  sim_car_info_len(): number;
  sim_state_ptr(): number;
  sim_car_info_ptr(): number;
  sim_add_box(hx: number, hy: number, hz: number, x: number, y: number, z: number, qx: number, qy: number, qz: number, qw: number, surface: number): number;
  sim_shift_origin(dx: number, dy: number, dz: number): void;
  sim_set_spawn(x: number, y: number, z: number, yaw: number): void;
  sim_reset_car(): void;
  sim_set_input(throttle: number, brake: number, steer: number, handbrake: number): void;
  sim_step(): void;
  sim_params_json_ptr(): number;
  sim_params_json_len(): number;
  sim_param_count(): number;
  sim_param_get(i: number): number;
  sim_param_set(i: number, v: number): void;
  sim_apply_preset(id: number): void;
  sim_scratch(bytes: number): number;
  sim_add_trimesh(nVerts: number, nTris: number, surface: number): number;
  sim_add_npc(hx: number, hy: number, hz: number): number;
  sim_remove_npc(id: number): number;
  sim_set_npc_poses(n: number): void;
  sim_set_conditions(powerScale: number, wetness: number): void;
  sim_car_velocity(axis: number): number;
  sim_apply_car_impulse(ix: number, iy: number, iz: number, px: number, py: number, pz: number): void;
  /** Missing from a WASM built before gunfire (−1 = no hit is assumed then). */
  sim_raycast?(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number): number;
  sim_ray_normal?(axis: number): number;
  sim_set_car_dims(hx: number, hy: number, hz: number, wbFront: number, wbRear: number, track: number, mountY: number, wheelRadius: number): void;
  sim_remove_static(id: number): number;
  sim_set_ground_surface(surface: number): void;
  sim_race_len(): number;
  sim_race_ptr(): number;
  sim_select(car: number): void;
  sim_add_car(): number;
  sim_remove_car(car: number): void;
  sim_car_follow(on: number, x: number, y: number, z: number, qx: number, qy: number, qz: number, qw: number, vx: number, vy: number, vz: number): void;
  sim_car_ghost(on: number): void;
  sim_place_car(x: number, y: number, z: number, yaw: number, speed: number): void;
  sim_hits_ptr(): number;
  sim_hits_take(): number;
  sim_race_tune_begin(pace: number, gears: number): void;
  sim_race_tune_param(i: number, v: number): void;
  sim_race_tune_extra(i: number, v: number): void;
  sim_race_tune_gear(i: number, ratio: number): void;
  sim_race_tune_end(): void;
  sim_race_tyres(kind: number, wearScale: number): void;
  sim_race_track(water: number, trackTemp: number, airTemp: number): void;
  sim_race_air(drag: number, downforce: number, wx: number, wz: number): void;
  sim_race_damage(front: number, rear: number, left: number, right: number, engine: number, lost: number): void;
  sim_race_limiter(speed: number): void;
  sim_race_fuel(kg: number): void;
  sim_race_wear(i: number, wear: number, surface: number, core: number): void;
  sim_race_model(what: number, kind: number, a: number, b: number, c: number, d: number): number;
}

/** Extras of a race set-up that are not tuning parameters. Order as in `Tune::set_extra` (race.rs). */
const EXTRAS = ['aeroFront', 'openWheels', 'leanMax', 'fuel', 'burn', 'heat', 'wear', 'slip', 'loadSense', 'comZ'] as const;
export type RaceExtra = (typeof EXTRAS)[number];

/** One blow between two cars in the same physics, or a car and the world. */
export interface CarHit {
  /** Index of the car it is about (0: the player's), and of what it met (−1: a wall or the like, −2: a tyre wall). */
  car: number;
  by: number;
  /** Impulse on `car`, N·s, and where, both world. */
  impulse: [number, number, number];
  point: [number, number, number];
}

export interface CarDims {
  half: [number, number, number];
  wbFront: number;
  wbRear: number;
  track: number;
  mountY: number;
  wheelRadius: number;
}

export interface CarInfo {
  halfExtents: [number, number, number];
  wheelMounts: [number, number, number][];
  wheelRadius: number;
  suspRest: number;
}

/**
 * Thin wrapper over the Rust simulation. Keeps the previous and current
 * state so the renderer can interpolate between fixed steps. No per-frame
 * allocations: views over WASM memory are only rebuilt if memory grows.
 */
/** A SimBridge seen from one map's frame (see SimBridge.framed). */
export interface FramedSim extends SimBridge {
  /** Removes every static and NPC added through this view. */
  removeAll(): void;
}

export class SimBridge {
  readonly prev = new Float32Array(STATE_LEN);
  readonly curr = new Float32Array(STATE_LEN);
  carInfo: CarInfo;
  readonly params: ParamInfo[];
  private view: Float32Array;
  private viewBuffer: ArrayBuffer | null;

  private constructor(private ex: SimExports, readonly dt: number) {
    if (ex.sim_state_len() !== STATE_LEN || ex.sim_car_info_len() !== CAR_INFO_LEN) {
      throw new Error('carwala_sim.wasm is out of date with SimBridge.ts; run `npm run wasm`');
    }
    this.viewBuffer = ex.memory.buffer;
    this.view = new Float32Array(this.viewBuffer, ex.sim_state_ptr(), STATE_LEN);
    this.carInfo = this.readCarInfo();
    const json = new TextDecoder().decode(
      new Uint8Array(ex.memory.buffer, ex.sim_params_json_ptr(), ex.sim_params_json_len()),
    );
    this.params = (JSON.parse(json) as Omit<ParamInfo, 'index'>[]).map((p, index) => ({ ...p, index }));
    this.defaults = this.params.map((p) => ex.sim_param_get(p.index));
    this.syncBoth();
  }

  private readCarInfo(): CarInfo {
    const i = new Float32Array(this.ex.memory.buffer, this.ex.sim_car_info_ptr(), CAR_INFO_LEN);
    return {
      halfExtents: [i[0], i[1], i[2]],
      wheelMounts: [0, 1, 2, 3].map((w) => [i[3 + w * 3], i[4 + w * 3], i[5 + w * 3]] as [number, number, number]),
      wheelRadius: i[15],
      suspRest: i[16],
    };
  }

  private refreshCarInfo() {
    this.carInfo = this.readCarInfo();
    this.syncBoth();
  }

  static async load(dt: number): Promise<SimBridge> {
    const res = await getFile(wasmUrl);
    const { instance } = await WebAssembly.instantiateStreaming(res, {});
    const ex = instance.exports as unknown as SimExports;
    ex.sim_init(dt);
    return new SimBridge(ex, dt);
  }

  /** From the wasm file's bytes, without a browser (the headless checks). */
  static async open(wasm: BufferSource, dt: number): Promise<SimBridge> {
    const { instance } = await WebAssembly.instantiate(wasm, {});
    const ex = instance.exports as unknown as SimExports;
    ex.sim_init(dt);
    return new SimBridge(ex, dt);
  }

  /** Adds a static box; returns an id for removeStatic. */
  addBox(
    half: [number, number, number],
    pos: [number, number, number],
    quat: [number, number, number, number] = [0, 0, 0, 1],
    surface: Surface = Surface.Asphalt,
  ): number {
    return this.ex.sim_add_box(half[0], half[1], half[2], pos[0], pos[1], pos[2], quat[0], quat[1], quat[2], quat[3], surface);
  }

  /**
   * Moves the world's origin by (dx, dz): the car (keeping its motion), every static, the NPCs
   * and the spawn point shift together. Used when the car drives across into the next map.
   */
  shiftOrigin(dx: number, dz: number) {
    this.ex.sim_shift_origin(dx, 0, dz);
    for (const a of [this.prev, this.curr]) {
      a[S.pos] += dx;
      a[S.pos + 2] += dz;
    }
    this.curr.set(this.liveView());
  }

  /**
   * This sim seen from a map placed at `frame` (its coordinates + frame = the sim's): statics and
   * NPC poses it adds are shifted into the sim's frame. `frame` is read on every call, so moving
   * it (after shiftOrigin) applies to what is added from then on. It also keeps track of what it
   * added, for `removeAll` (a map's ramps, speed breakers and the like when it is dropped).
   */
  framed(frame: { x: number; z: number }): FramedSim {
    const base = this;
    const f = Object.create(base) as FramedSim;
    const statics = new Set<number>(), npcs = new Set<number>();
    const keep = (id: number) => (id && statics.add(id), id);
    f.addBox = (half, pos, quat, surface) => keep(base.addBox(half, [pos[0] + frame.x, pos[1], pos[2] + frame.z], quat, surface));
    f.addTrimesh = (pos, idx, surface, smooth) => {
      if (!frame.x && !frame.z) return keep(base.addTrimesh(pos, idx, surface, smooth));
      const p = new Float32Array(pos);
      for (let i = 0; i < p.length; i += 3) {
        p[i] += frame.x;
        p[i + 2] += frame.z;
      }
      return keep(base.addTrimesh(p, idx, surface, smooth));
    };
    f.removeStatic = (id) => {
      statics.delete(id);
      return base.removeStatic(id);
    };
    f.addNpc = (hx, hy, hz) => {
      const id = base.addNpc(hx, hy, hz);
      npcs.add(id);
      return id;
    };
    f.removeNpc = (id) => {
      npcs.delete(id);
      base.removeNpc(id);
    };
    f.removeAll = () => {
      for (const id of statics) base.removeStatic(id);
      for (const id of npcs) base.removeNpc(id);
      statics.clear();
      npcs.clear();
    };
    f.setNpcPoses = (data, n) => {
      if (!frame.x && !frame.z) return base.setNpcPoses(data, n);
      const d = data.slice(0, n * 5);
      for (let i = 0; i < n; i++) {
        d[i * 5 + 1] += frame.x;
        d[i * 5 + 3] += frame.z;
      }
      base.setNpcPoses(d, n);
    };
    return f;
  }

  /**
   * Adds a static triangle-mesh collider (positions xyz, triangle indices).
   * Returns an id for removeStatic, or 0 if the mesh was rejected.
   * `smooth`: a closed, outward-wound prop cars drive on and scrape along (stunt ramps): the
   * chassis glides over the edges between its triangles and slides along its sides.
   */
  addTrimesh(pos: Float32Array, idx: Uint32Array, surface: Surface, smooth = false): number {
    const ptr = this.ex.sim_scratch((pos.length + idx.length) * 4);
    // sim_scratch may grow memory: take views after it.
    const mem = this.ex.memory.buffer;
    new Float32Array(mem, ptr, pos.length).set(pos);
    new Uint32Array(mem, ptr + pos.length * 4, idx.length).set(idx);
    return this.ex.sim_add_trimesh(pos.length / 3, idx.length / 3, surface | (smooth ? 0x100 : 0));
  }

  /** Adds a kinematic box (NPC vehicle) whose base sits on its pose. */
  addNpc(hx: number, hy: number, hz: number): number {
    return this.ex.sim_add_npc(hx, hy, hz);
  }

  removeNpc(id: number) {
    this.ex.sim_remove_npc(id);
  }

  /** Poses for the next step: `data` holds [id, x, y, z, yaw] × n. */
  setNpcPoses(data: Float32Array, n: number) {
    if (!n) return;
    const ptr = this.ex.sim_scratch(n * 20);
    new Float32Array(this.ex.memory.buffer, ptr, n * 5).set(data.subarray(0, n * 5));
    this.ex.sim_set_npc_poses(n);
  }

  /** Engine multiplier (nitro × damage) and road wetness 0..1. */
  /** The car's velocity (m/s, world frame). */
  carVelocity(out: { x: number; y: number; z: number }) {
    out.x = this.ex.sim_car_velocity(0);
    out.y = this.ex.sim_car_velocity(1);
    out.z = this.ex.sim_car_velocity(2);
    return out;
  }

  /** Impulse (N·s) on the car at a world point, for hits the game resolves itself. */
  applyCarImpulse(ix: number, iy: number, iz: number, px: number, py: number, pz: number) {
    this.ex.sim_apply_car_impulse(ix, iy, iz, px, py, pz);
  }

  /**
   * Distance along a ray from (ox, oy, oz) in unit direction (dx, dy, dz) to the first static,
   * ground or NPC box within `max` m (the player's car is ignored), or −1. The hit's normal goes
   * into `normal` when given. No allocation.
   */
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number, normal?: { x: number; y: number; z: number }) {
    const ex = this.ex;
    if (!ex.sim_raycast) return -1;
    const t = ex.sim_raycast(ox, oy, oz, dx, dy, dz, max);
    if (t >= 0 && normal && ex.sim_ray_normal) {
      normal.x = ex.sim_ray_normal(0);
      normal.y = ex.sim_ray_normal(1);
      normal.z = ex.sim_ray_normal(2);
    }
    return t;
  }

  setConditions(powerScale: number, wetness: number) {
    this.ex.sim_set_conditions(powerScale, wetness);
  }

  private dims = '';

  /**
   * Rebuilds the chassis for a different car body (keeps its pose, 0.3 m up so that nothing is stuck in the
   * road). The same body again is left standing as it is. True if it was rebuilt.
   */
  setCarDims(d: CarDims) {
    const key = [d.half, d.wbFront, d.wbRear, d.track, d.mountY, d.wheelRadius, this.getParam(this.paramIndex('ride_kind'))].join();
    if (key === this.dims) return false;
    this.dims = key;
    this.ex.sim_set_car_dims(d.half[0], d.half[1], d.half[2], d.wbFront, d.wbRear, d.track, d.mountY, d.wheelRadius);
    this.refreshCarInfo();
    return true;
  }

  /** Lets a freshly built car drop onto its springs at once, instead of in front of the player. */
  settle(steps = 90) {
    this.setInput(0, 0, 0, true);
    for (let i = 0; i < steps; i++) this.ex.sim_step();
    this.syncBoth();
  }

  removeStatic(id: number) {
    return this.ex.sim_remove_static(id) === 1;
  }

  setGroundSurface(surface: Surface) {
    this.ex.sim_set_ground_surface(surface);
  }

  setSpawn(x: number, y: number, z: number, yaw: number) {
    this.ex.sim_set_spawn(x, y, z, yaw);
  }

  setInput(throttle: number, brake: number, steer: number, handbrake: boolean) {
    this.ex.sim_set_input(throttle, brake, steer, handbrake ? 1 : 0);
  }

  getParam(index: number): number {
    return this.ex.sim_param_get(index);
  }

  setParam(index: number, value: number) {
    this.ex.sim_param_set(index, value);
  }

  paramIndex(key: string): number {
    return this.params.findIndex((p) => p.key === key);
  }

  setParamByKey(key: string, value: number) {
    const i = this.paramIndex(key);
    if (i >= 0) this.setParam(i, value);
  }

  private defaults: number[] | null = null;

  /** Restores every parameter to the sim's built-in defaults. */
  resetParams() {
    this.defaults ??= this.params.map((p) => this.getParam(p.index));
    this.defaults.forEach((v, i) => this.setParam(i, v));
  }

  applyPreset(id: number) {
    this.ex.sim_apply_preset(id);
  }

  step() {
    this.prev.set(this.curr);
    this.ex.sim_step();
    this.curr.set(this.liveView());
    if (this.cars.length) for (const c of this.cars) c.pull();
    if (this.hitListeners.length) this.readHits();
  }

  resetCar() {
    this.ex.sim_reset_car();
    this.syncBoth();
  }

  private syncBoth() {
    this.curr.set(this.liveView());
    this.prev.set(this.curr);
  }

  private liveView(): Float32Array {
    if (this.ex.memory.buffer !== this.viewBuffer) {
      this.viewBuffer = this.ex.memory.buffer;
      this.view = new Float32Array(this.ex.memory.buffer, this.ex.sim_state_ptr(), STATE_LEN);
    }
    return this.view;
  }

  // ---- Circuit racing (all of it off until setRaceTyres; the city drives exactly as without it) ----

  private raceView: Float32Array | null = null;

  /** This car's race numbers after the last step: see RACE. Not interpolated. */
  get race(): Float32Array {
    const buf = this.ex.memory.buffer;
    if (this.raceView?.buffer !== buf) this.raceView = new Float32Array(buf, this.ex.sim_race_ptr(), RACE_LEN);
    return this.raceView!;
  }

  /**
   * Fits four fresh race tyres, warmed in their blankets, and puts missing or flat wheels right; null goes back to the
   * city's tyres and handling. `wearScale`: see tyreModel.ts.
   */
  setRaceTyres(kind: TyreKind | null, wearScale = 1) {
    this.ex.sim_race_tyres(kind ? TYRES.indexOf(kind) : -1, wearScale);
    this.raceView = null;
  }

  /** The set-up last given to `setRaceTune`. */
  tuned: RaceTune | null = null;

  /** The circuit's set-up for this vehicle (setup.ts `fitRaceCar` does it all). Call before setRaceTyres. */
  setRaceTune(t: RaceTune) {
    const ex = this.ex;
    this.tuned = t;
    ex.sim_race_tune_begin(t.pace, t.gears?.length ?? 0);
    t.gears?.forEach((g, i) => ex.sim_race_tune_gear(i, g));
    for (const k in t.params) {
      const i = this.paramIndex(k);
      if (i >= 0) ex.sim_race_tune_param(i, t.params[k]);
    }
    EXTRAS.forEach((k, i) => t[k] !== undefined && ex.sim_race_tune_extra(i, t[k]!));
    ex.sim_race_tune_end();
  }

  /** Under the car right now: standing water (mm) and temperatures (°C). */
  setTrack(waterMm: number, trackTemp: number, airTemp: number) {
    this.ex.sim_race_track(waterMm, trackTemp, airTemp);
  }

  /** Air the car runs into: drag and downforce as factors (1, 1 in the clear), and the wind over the ground, m/s. */
  setAir(drag: number, downforce: number, windX: number, windZ: number) {
    this.ex.sim_race_air(drag, downforce, windX, windZ);
  }

  /** What damage does to the driving: lost wings, bent bodywork and wheels, a sick engine. */
  setDamageForces(d: Damage) {
    this.ex.sim_race_damage(d.front, d.rear, d.left, d.right, d.engine, d.lost);
  }

  /** Holds the car to the pit lane's speed (m/s). */
  setPitLimiter(on: boolean, speed = 80 / 3.6) {
    this.ex.sim_race_limiter(on ? speed : 0);
  }

  /** Fuel on board, kg. It weighs what it weighs and burns off with the throttle; it never runs dry. */
  setFuel(kg: number) {
    this.ex.sim_race_fuel(kg);
  }

  /** A tyre that isn't new: wear 0..1 and temperatures, °C (a restart, a check). */
  setTyre(i: number, wear: number, surface: number, core: number) {
    this.ex.sim_race_wear(i, wear, surface, core);
  }

  /** The Rust side of tyreModel.ts, for the check that the two agree: see `race::model`. */
  raceModel(what: number, kind: number, a: number, b: number, c: number, d: number) {
    return this.ex.sim_race_model(what, kind, a, b, c, d);
  }

  // ---- More cars in the same physics ----

  private cars: CarSim[] = [];
  private hitListeners: ((h: CarHit) => void)[] = [];
  private readonly hit: CarHit = { car: 0, by: -1, impulse: [0, 0, 0], point: [0, 0, 0] };

  /**
   * Another real car in this world (up to 9 more): its own body, engine, tyres and damage, colliding with everything by
   * its true weight. It answers to the same calls as the player's car, so `fitRaceCar(car, ...)` works on it: a bot drives
   * it with `setInput`; a car that is driven elsewhere is steered along with `follow`. `step()` on the main sim moves them all.
   */
  addCar(): CarSim {
    const base = this, ex = this.ex, id = ex.sim_add_car();
    if (!id) throw new Error('No room for another car');
    const own: Record<string, unknown> = {};
    for (const k of Object.keys(ex)) {
      const f = (ex as unknown as Record<string, unknown>)[k];
      own[k] = typeof f === 'function'
        ? (...a: number[]) => {
            ex.sim_select(id);
            const r = (f as (...a: number[]) => number)(...a);
            ex.sim_select(0);
            return r;
          }
        : f;
    }
    const c = Object.create(SimBridge.prototype) as CarSim;
    Object.assign(c, { ex: own, dt: this.dt, prev: new Float32Array(STATE_LEN), curr: new Float32Array(STATE_LEN), params: this.params, defaults: this.defaults, dims: '', cars: [], hitListeners: [], raceView: null, viewBuffer: null, tuned: null, id });
    c.pull = () => {
      c.prev.set(c.curr);
      c.curr.set(c.liveView());
    };
    c.step = () => { throw new Error('step the main sim'); };
    c.follow = (x, y, z, qx, qy, qz, qw, vx, vy, vz) => own_(own).sim_car_follow(1, x, y, z, qx, qy, qz, qw, vx, vy, vz);
    c.unfollow = () => own_(own).sim_car_follow(0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0);
    c.remove = () => {
      const i = base.cars.indexOf(c);
      if (i < 0) return;
      base.cars.splice(i, 1);
      ex.sim_remove_car(id);
    };
    c.carInfo = c.readCarInfo();
    c.syncBoth();
    this.cars.push(c);
    return c;
  }

  /** See-through for the other cars (ghost races, a car just put back on the track); it still meets the walls. */
  setGhost(on: boolean) {
    this.ex.sim_car_ghost(on ? 1 : 0);
  }

  /** Puts the car somewhere at once (not its spawn point), standing or rolling at `speed` m/s along its heading. */
  place(x: number, y: number, z: number, yaw: number, speed = 0) {
    this.ex.sim_place_car(x, y, z, yaw, speed);
    this.syncBoth();
  }

  /** Every blow a car in the race takes, straight after the step it happened in. The object is reused. */
  onCarHit(f: (h: CarHit) => void): () => void {
    this.hitListeners.push(f);
    return () => {
      const i = this.hitListeners.indexOf(f);
      if (i >= 0) this.hitListeners.splice(i, 1);
    };
  }

  private readHits() {
    const n = this.ex.sim_hits_take();
    if (!n) return;
    const v = new Float32Array(this.ex.memory.buffer, this.ex.sim_hits_ptr(), n * 8), h = this.hit;
    for (let i = 0; i < n; i++) {
      const o = i * 8;
      h.car = v[o];
      h.by = v[o + 1];
      for (let k = 0; k < 3; k++) {
        h.impulse[k] = v[o + 2 + k];
        h.point[k] = v[o + 5 + k];
      }
      for (const f of this.hitListeners) f(h);
    }
  }
}

const own_ = (o: Record<string, unknown>) => o as unknown as SimExports;

/** A second, third... car in the player's physics (see `SimBridge.addCar`). */
export interface CarSim extends SimBridge {
  /** 1..9; the player's car is 0. */
  readonly id: number;
  /** @internal */
  pull(): void;
  /**
   * For a car driven on another computer: call every frame with where it is now (already carried forward over the delay)
   * and how fast it goes. It is led there by its velocity, so it still pushes and is pushed; after a blow it flies free
   * for a moment before it is led back.
   */
  follow(x: number, y: number, z: number, qx: number, qy: number, qz: number, qw: number, vx: number, vy: number, vz: number): void;
  unfollow(): void;
  remove(): void;
}
