/** What the crowd is made of: tuning numbers, a person, a fight, what it tells the game. The rules are in Crowd.ts. */
import * as THREE from 'three/webgpu';
import type { Edge } from '../world/delhi/RoadGraph';
import type { Scene } from './social';
import { INJURY, J, NJ, type BlowKind } from './crowdLogic';

export const CAP = 560;
/** Puffs of dust and flying chappals at once. */
export const BITS = 96;
export const SPAWN_MIN = 16;
export const SPAWN_MAX = 105;
/** Beyond this, people leave as soon as nobody can see them. */
export const DESPAWN = 140;
/** Faded out completely by here (and dropped): nobody vanishes at the edge of the crowd. */
export const GONE = 152;
/** Seconds to fade someone in or out when it has to happen in plain view. */
export const FADE = 0.55;
/** In plain view, new people only appear this far off (faded in); a bit nearer while the crowd is thin (open roads). */
export const SPAWN_SEEN = 70;
export const SPAWN_THIN = 50;
/** Line-of-sight tests per frame (each walks the line through the building grid). */
export const LOS_BUDGET = 40;
/**
 * A zero that is a double (-0 is never a small integer to V8). Numeric fields that will hold
 * fractions start with it, so the object's shape is fixed from the start: a field first set to
 * integer 0 changes the shape of every person the first time it takes a fraction (the first
 * fight, the first person knocked down), which throws the crowd's code back to the slow
 * interpreter for a few frames: a visible hitch. -0 behaves as 0 in all the sums here.
 */
export const D0 = -0;
/** Walkable edges looked at a frame when rebuilding the list of streets near the player. */
export const SCAN_SLICE = 400;
/** People looked at a frame when searching for a street fight, and onlookers asked a time. */
export const SEEK_SLICE = 12;
export const RECRUIT_ASK = 5;

/** What a fight move is, as stored on the fighter. */
export const BLOW: Record<BlowKind, number> = { shove: 0, punch: 1, swing: 2, point: 3 };

export interface Fight {
  id: number;
  kind: 'street' | 'roadrage';
  /** Where it is: the ring of onlookers forms round this. */
  x: number;
  z: number;
  a: Ped;
  /** The other fighter, or null: a lone driver shouting at the player. */
  b: Ped | null;
  watchers: Ped[];
  /** Seconds in the current stage. */
  t: number;
  /** 0 closing in, 1 face-off (shouting, shoves), 2 brawl, 3 pulled apart. */
  stage: 0 | 1 | 2 | 3;
  faceoff: number;
  dur: number;
  beat: number;
  bark: number;
  recruit: number;
  /** Which way the pair circles. */
  orbit: number;
  /** Whose go it is. */
  turn: number;
}

export interface Ped {
  slot: number;
  edge: Edge;
  s: number;
  dir: 1 | -1;
  lat: number;
  latTarget: number;
  speed: number;
  walk: number;
  phase: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** >0: lying on the ground after being hit. */
  down: number;
  dodge: number;
  idle: number;
  crossing: boolean;
  /** >0: running after the player, shouting. */
  chase: number;
  /** Kurta and braid (else shirt and trousers). */
  fem: boolean;
  /** Man in kurta-pyjama instead of shirt and trousers. */
  kurta: boolean;
  /** Sikh man: beard and turban. */
  sikh: boolean;
  /** Woman in a saree (else kurta, when fem). */
  saree: boolean;
  /** child: schoolkid ~0.62 scale; old: grey hair, a stoop, sometimes a stick. */
  age: 'adult' | 'child' | 'old';
  stick: boolean;
  /** Height scale and body mass (kg). */
  size: number;
  kg: number;
  /** Thrown by a car: velocity, hip height (world y), ground height, tumble about the hips. Also a fighter's knock-back. */
  vx: number;
  vy: number;
  vz: number;
  hipY: number;
  gy: number;
  /** Thrown: body orientation and angular velocity (world, rad/s). */
  ori: THREE.Quaternion;
  w: THREE.Vector3;
  /** Joint angles now (see J), eased toward the pose of the moment. */
  j: Float32Array;
  /** The sprawl they end up in after a fall (picked at the hit). */
  sprawl: Float32Array;
  /** Body width: thin to heavy (scales x and, less, z). */
  build: number;
  /** >0: shoved by a slow car, stumbling back. */
  stagger: number;
  /** >0: limping after getting up. */
  hurt: number;
  /** Injured by a gangster: where (1 on, see WOUNDS; 0 not). The stain stays; the rest lasts as long as `hurt`. */
  wound: number;
  /** The stain: its spot (packStain), its radius now and once it has soaked in (m). */
  stain: number;
  soak: number;
  soakTo: number;
  /** How bent over they are with it (rad), eased. */
  hunch: number;
  /** Has touched the ground since being thrown. */
  landed: boolean;
  /** Left normal of the edge where they last walked (world), to turn sideways steps into offsets. */
  nx: number;
  nz: number;

  /** Drawn opacity (dithered), and whether it is rising (1), falling (-1, dropped at 0) or steady. */
  alpha: number;
  fadeDir: number;
  /** Last frame's position, smoothed velocity and ground speed: the legs move with what the body actually does. */
  ox: number;
  oz: number;
  mvx: number;
  mvz: number;
  gs: number;
  /** 0 walk … 1 run, eased. */
  gait: number;
  /** Hip drop from the walk cycle (m, ≤ 0), so the planted foot stays on the ground. */
  bob: number;
  /** Eased kerb height under them. */
  kerb: number;
  /** >0: at the kerb looking both ways before crossing; how long they've waited for a gap. */
  wait: number;
  waited: number;
  /** Crossing with traffic coming: hurry. */
  hurry: boolean;
  /** >0: has seen the car coming, about to jump aside. */
  react: number;
  /** Sidestep round a post or a parked car (added to the lateral target) and for how long. */
  avoid: number;
  avoidT: number;
  /** The street they turn into at the coming corner (picked a few metres early, to round the corner). */
  next: Edge | null;
  nextDir: 1 | -1;
  nextLat: number;
  corner: number;
  /** Heading to turn to when not walking anywhere (NaN: keep), and whether to face it even while moving. */
  want: number;
  face: boolean;

  /** In a fight: 1 fighting, 2 watching; 3: frozen and fading (lost their street at a map seam). */
  role: 0 | 1 | 2 | 3;
  fight: Fight | null;
  /** Onlooker's business: 0 hands on hips, 1 filming, 2 shouting, 3 arms folded, 4 pulling a fighter away. */
  act: number;
  /** 0/1: which fighter a puller holds back. */
  pull: number;
  ringA: number;
  ringR: number;
  /** The fight move under way: time left, length, kind (BLOW), when it lands (0..1), landed yet, which arm. */
  atk: number;
  atkLen: number;
  atkKind: number;
  atkAt: number;
  atkHit: boolean;
  atkSide: number;
  /** >0: reeling from a blow (knock-back in vx, vz); >0: ducking a swing. */
  struck: number;
  duck: number;
  /** >0: running away (the player drove at them), along (fleeX, fleeZ). */
  flee: number;
  fleeX: number;
  fleeZ: number;
  /** Road rage: their car door, where they go back to (and get in) when it's over. */
  home: { x: number; z: number; yaw: number } | null;
  homeT: number;
  homeRun: boolean;
  /** The last fight they decided about (so they're asked once). */
  seenFight: number;
  /** Ground height under them while off the footpath. */
  yT: number;
  removed: boolean;

  // --- With other people (social.ts) ---
  /** What sort of person (TRAIT bits). */
  trait: number;
  /** What they are part of, as which part, which of its steps they're at (and for how long; how long this one lasts). */
  scene: Scene | null;
  part: number;
  step: number;
  stepT: number;
  hold: number;
  /** The gesture they're making (gestures.ts, 0: none), for how long now, and until when. */
  g: number;
  gT: number;
  gLen: number;
  /** Their place in the scene and the way they face there; got there. */
  goX: number;
  goY: number;
  goZ: number;
  goYaw: number;
  set: boolean;
  /** Pushed off the straight line there by people in the way; a walker in company: pushed off their place in it. */
  shX: number;
  shZ: number;
  /** How long they've been on the way there. */
  late: number;
  /** Looking at: 0 nothing special, 1 a point, 2 a person, 3 the player's car. */
  gaze: number;
  gazeAt: Ped | null;
  gazeX: number;
  gazeY: number;
  gazeZ: number;
  /** Whose hand (or back, or feet) theirs goes to; or the point it goes to. */
  partner: Ped | null;
  handX: number;
  handY: number;
  handZ: number;
  /** In the hand: 1 a cup of tea, 2 a leaf bowl. */
  cup: number;
  /** >0: just startled; has just talked to somebody (asks for nothing yet); has just taken notice of the car. */
  shock: number;
  met: number;
  seen: number;
  /** Has a thing to say to the driver (1); at a counter: 10 + the place there. */
  angry: number;
  /** The last gathering they decided about. */
  saw: number;
  /** Walking slower or faster than usual (on the phone, late). */
  pace: number;
  /** Which way they stand while they stand about (NaN: as they stopped). */
  stand: number;
  /** In company: who they walk with (and which of them they are), how many walk with them; whose hand they hold. */
  lead: Ped | null;
  rank: number;
  leads: number;
  hand: Ped | null;
  /** Their place beside (left) and before the one they walk with, and until when they fall in behind (something in the way). */
  off: number;
  gap: number;
  fold: number;
  /** Eased: back bent (rad), shoulder turned in passing and to where, how far into sitting or crouching (0..1), and with it how far the hips are down and behind the feet (m). */
  bow: number;
  twist: number;
  twistTo: number;
  low: number;
  sink: number;
  back: number;
}

export interface Look {
  fem: boolean;
  kurta: boolean;
  sikh: boolean;
  saree: boolean;
  age: Ped['age'];
  stick: boolean;
  size: number;
  build: number;
  kg: number;
}

/**
 * Made by a constructor, field by field: V8 keeps an object literal of more than 128 fields as a hash table,
 * and everything the crowd does with people then takes four times as long. Fractional fields start as D0
 * (see there); the rest are whole numbers, flags or objects.
 */
export interface Person extends Ped {}
export class Person {
  constructor(slot: number, edge: Edge, s: number, x: number, y: number, z: number, yaw: number, look: Look, walk: number, phase: number) {
    this.slot = slot; this.edge = edge; this.s = s; this.dir = 1; this.lat = D0; this.latTarget = D0; this.speed = walk; this.walk = walk;
    this.phase = phase; this.x = x; this.y = y; this.z = z; this.yaw = yaw; this.down = D0; this.dodge = D0; this.idle = D0; this.crossing = false;
    this.chase = D0; this.fem = look.fem; this.kurta = look.kurta; this.sikh = look.sikh; this.saree = look.saree; this.age = look.age;
    this.stick = look.stick; this.size = look.size; this.build = look.build; this.kg = look.kg; this.vx = D0; this.vy = D0; this.vz = D0;
    this.hipY = D0; this.gy = D0; this.ori = new THREE.Quaternion(); this.w = new THREE.Vector3(); this.j = new Float32Array(NJ);
    this.sprawl = new Float32Array(NJ); this.stagger = D0; this.hurt = D0; this.wound = 0; this.stain = 0; this.soak = D0; this.soakTo = D0;
    this.hunch = D0; this.landed = false; this.nx = D0; this.nz = D0; this.alpha = D0; this.fadeDir = 0; this.ox = x; this.oz = z; this.mvx = D0;
    this.mvz = D0; this.gs = D0; this.gait = D0; this.bob = D0; this.kerb = D0; this.wait = D0; this.waited = D0; this.hurry = false; this.react = D0;
    this.avoid = D0; this.avoidT = D0; this.next = null; this.nextDir = 1; this.nextLat = D0; this.corner = D0; this.want = NaN; this.face = false;
    this.role = 0; this.fight = null; this.act = 0; this.pull = D0; this.ringA = D0; this.ringR = D0; this.atk = D0; this.atkLen = D0;
    this.atkKind = 0; this.atkAt = 0.5; this.atkHit = false; this.atkSide = 1; this.struck = D0; this.duck = D0; this.flee = D0; this.fleeX = D0;
    this.fleeZ = D0; this.home = null; this.homeT = D0; this.homeRun = false; this.seenFight = -1; this.yT = y; this.removed = false; this.trait = 0;
    this.scene = null; this.part = 0; this.step = 0; this.stepT = D0; this.hold = D0; this.g = 0; this.gT = D0; this.gLen = Infinity; this.goX = x;
    this.goY = y; this.goZ = z; this.goYaw = yaw; this.set = false; this.late = D0; this.shX = D0; this.shZ = D0; this.gaze = 0; this.gazeAt = null; this.gazeX = D0;
    this.gazeY = D0; this.gazeZ = D0; this.partner = null; this.handX = D0; this.handY = D0; this.handZ = D0; this.cup = 0; this.shock = D0;
    this.met = D0; this.seen = D0; this.angry = 0; this.saw = -1; this.pace = 0.5; this.stand = NaN; this.lead = null; this.rank = 0; this.leads = 0;
    this.hand = null; this.off = D0; this.gap = D0; this.fold = D0; this.bow = D0; this.twist = D0; this.twistTo = D0; this.low = D0; this.sink = D0;
    this.back = D0;
  }
}

/** Sidesteps tried round something in the way. */
export const AVOID = [0.7, -0.7, 1.3, -1.3];
/** How close (m, middle to middle) people come to each other on a footway. */
export const PERSONAL = 0.62;
/** Colours the crowd's logic doesn't choose: hair, saree blouses, shoes, chappals. */
export const HAIR = [0x17120f, 0x1d1512, 0x120f0e, 0x2a1c14];
export const PACKS = [0x24305f, 0x8e2a2a, 0x2a4a3a, 0x1d1f22, 0xc05a1c], OFFICE = [0xdfe6f0, 0xf4f4f2, 0xbcd0e4, 0xe8dcc8, 0xc8b8d4], DARK = [0x2d3440, 0x1d1f22, 0x3a3a44, 0x4a4033];
export const KHAKI = 0xb59a68, DENIM = [0x3a5078, 0x2c3c5c, 0x5a78a8], BOXES = [0xd8501c, 0xb8202c, 0x1f7a4a];
export const BLOUSES = [0x1f4f3f, 0x6a1c2a, 0x15161a, 0xb8862b, 0x24305f, 0x8c2a6a, 0xe8d8b8];
export const SHOES = [0x201612, 0x3a2418, 0x15161a, 0x4a3323, 0xc9c9c4];
export const CHAPPALS = [0x4a2f1c, 0x6a4a2a, 0x2a1d16, 0x15161a, 0x8a5a2a];
/** Seconds of the down time spent getting up (sit, kneel, stand). */
export const GETUP = 1.9;
/** An arm's joints: shoulder, elbow, splay. */
export const LEFT = [J.shL, J.elL, J.asL] as const, RIGHT = [J.shR, J.elR, J.asR] as const;
/** Hurt by a gangster and not over it yet. */
export const injured = (p: Ped) => p.wound > 0 && p.hurt > 0;
/** How long getting up takes this one. */
export const rising = (p: Ped) => (injured(p) ? INJURY.rise : GETUP);
/** Injured people keep this far from the gang (m). */
export const SHY = 25;

export interface Bit {
  kind: 'dust' | 'chappal' | 'cup';
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  gy: number; yaw: number; roll: number; spin: number;
  age: number; life: number; size: number;
  c: THREE.Color;
}

/** A vehicle people step round or wait for (the traffic's agents). */
export interface CrowdVehicle {
  kind?: string;
  /** >0: held up for so many seconds (someone at the window of an auto). */
  stun?: number;
  crashed?: boolean;
  x: number;
  z: number;
  yaw: number;
  speed?: number;
  /** Half extents: width, height, length. */
  half: ArrayLike<number>;
}

export const G = 9.81;
export const HIP = 0.9;

export interface CrowdEvents {
  /** A shout from (x, z); `who` picks the voice (default: a passer-by). */
  bark(ev: 'pedDodge' | 'fast' | 'pedHit' | 'thelaHit' | 'fightShout' | 'fightCrowd' | 'fightScatter' | 'greet' | 'bargain' | 'sell' | 'chai' | 'hail' | 'crowd' | 'help' | 'thanks' | 'admire' | 'ask' | 'splashed' | 'honkedAt', x: number, z: number, who?: string): void;
  hit(): void;
  /** Someone hit the ground hard (landing speed m/s), for a thud; also a punch or shove landing. */
  thud?(v: number, x: number, z: number): void;
  /** Impulse (N·s) on the car at a point from hitting someone, and the car's Δv. */
  carImpulse(ix: number, iz: number, px: number, pz: number, dv: number): void;
}
