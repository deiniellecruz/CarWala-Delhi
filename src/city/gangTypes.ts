/** What the gangs are made of: tuning numbers, a man, a group, a car. The rules are in Gangs.ts (men) and GangCars.ts. */
import * as THREE from 'three/webgpu';
import type { Game } from '../game/Game';
import type { Edge } from '../world/delhi/RoadGraph';
import type { BuiltCar } from '../cars/CarModel';
import { Distant } from '../cars/distant';
import { FACES, FEATURE, makeLook, type Look } from './people';
import type { Body2 } from './contacts';
import type { GunTarget } from '../game/Weapons';

/** Men on foot at most, groups at once, and gang cars. */
export const MEN = 18;
export const GROUPS = 3;
/** Gang cars there can be at once (one is the rule; the others are built for a war). */
export const SUVS = 3;
/** Men leaning out of each car. */
export const GUNNERS = 2;
export const FIGURES = MEN + SUVS * GUNNERS;

/** Where a group walks in, and how far off it is dropped (m). */
export const SPAWN_MIN = 35;
export const SPAWN_MAX = 90;
/** From here on a group may appear in plain sight, on the road ahead (m). */
export const FAR_IN = 88;
export const DESPAWN = 165;
/** The player is clear of a gang on foot past this (m), for GIVE_UP seconds. */
export const AWAY = { posh: 58, street: 30 } as const;
export const GIVE_UP = 1.2;
/** The most damage (0..1) one row with a gang can do to the player's car: tense, never a wreck. */
export const DAMAGE_CAP = 0.07;
export const BULLET_DAMAGE = 0.003;
export const LATHI_DAMAGE = 0.004;
/** Least time between two rows the player did nothing to start (s). */
export const UNPROVOKED_GAP = 45;
/** Longest chase by car (s), and how far ahead shakes it off (m). */
export const CHASE_MAX = 38;
export const CHASE_LOST = 130;
export const SUV_KG = 2100;
export const MAN_KG = 74;
/** Coins for putting a hostile one down, and for stopping their car. */
export const REWARD = 100;
export const REWARD_SUV = 300;
/** How often it is two gangs at war instead of one car on its own, and how fast the one that runs is (m/s). */
export const WAR_SHARE = 0.45, RUN_V = 24;
/** Seconds out in deep water before its engine drowns. */
export const FLOODED = 9;

export const HIP = 0.9;
export const G = 9.81;
export const GETUP = 1.6;
export const SPARKS = 60;
export const SKINS = [0xb07a55, 0x9a6845, 0x8a5a3c, 0x7d5236];

/** A man's colours and extras: skin at random, a gold pistol, silk scarf and rose for the posh boss. */
export function dressed(posh: boolean, boss: boolean, band: boolean): Look {
  const l = makeLook();
  l.tints.set([SKINS[Math.floor(Math.random() * SKINS.length)], ...(posh ? [0x121217, 0x121217, 0x0f0c0b, boss ? 0xe0ae48 : 0x34363c, 0x08080a] : [0xfaf8f2, 0xf3efe3, 0x0f0c0b, 0xc22a2a, 0x4a2a16])]);
  // Hard faces: the boss has gone grey in the trade, some of the street men are bald.
  l.face = boss ? FACES.middle : Math.random() < 0.55 ? FACES.rough : !posh && Math.random() < 0.4 ? FACES.old : FACES.middle;
  l.fat = boss ? 0.06 : Math.random() ** 2 * 0.05;
  if (!posh && !band && l.face !== FACES.old && Math.random() < 0.6) l.features = FEATURE.mop;
  l.features |= (posh ? FEATURE.legs : 0) | (posh && boss ? FEATURE.scarf : 0) | (band ? FEATURE.band : 0);
  return l;
}
/** What each weapon is among the body's parts (Weapon). */
export const ARMED = [FEATURE.pistol, FEATURE.lathi, FEATURE.knife, FEATURE.katta] as const;
export const HELD = FEATURE.pistol | FEATURE.lathi | FEATURE.knife | FEATURE.katta;
/** How much of a direction lies along one axis (column at `c`) of a matrix with scale. */
export const along = (p: THREE.Vector3, e: ArrayLike<number>, c: number) => (p.x * e[c] + p.y * e[c + 1] + p.z * e[c + 2]) / (e[c] * e[c] + e[c + 1] * e[c + 1] + e[c + 2] * e[c + 2]);
export const leaning = (s: Suv) => s.on && s.lean > 0.02;

export type Kind = 'posh' | 'street';
export type Ped = Game['crowd']['peds'][number];
export type Agent = Game['traffic']['agents'][number];
/** cast: players in an Omni job's scene (game/Kidnap.ts), who go where it sends them. */
export type Mode = 'roam' | 'loiter' | 'warn' | 'attack' | 'calm' | 'flee' | 'cast';
/** 0 pistol, 1 lathi, 2 knife, 3 katta (country pistol). */
export type Weapon = 0 | 1 | 2 | 3;
export const isGun = (w: Weapon) => w === 0 || w === 3;

export interface Man extends GunTarget {
  g: Group;
  /** In a scene: where to go and how fast, which way to face when there; being dragged off, or doing the dragging. */
  go?: { x: number; z: number; v: number } | null;
  face?: number;
  held2?: 'dragged' | 'drags';
  boss: boolean;
  weapon: Weapon;
  /** Place in the formation (left, ahead; m). */
  fx: number;
  fz: number;
  /** Idle habit: 0 arms folded, 1 hand in pocket, 2 hands on hips, 3 straightens his jacket / twirls his moustache. */
  habit: number;
  x: number;
  y: number;
  z: number;
  gy: number;
  yaw: number;
  /** Smoothed ground velocity, last position, gait (as the pedestrians'). */
  ox: number;
  oz: number;
  mvx: number;
  mvz: number;
  gs: number;
  gait: number;
  phase: number;
  bob: number;
  /** Heading to turn to (NaN: the way he walks). */
  want: number;
  size: number;
  build: number;
  look: Look;
  j: Float32Array;
  sprawl: Float32Array;
  /** Lathi: its direction in the body's frame, eased. */
  pole: THREE.Vector3;
  alpha: number;
  /** Weapon out: 0..1. */
  drawn: number;
  fire: number;
  recoil: number;
  /** A blow under way: time left, length, landed yet. */
  atk: number;
  atkLen: number;
  atkHit: boolean;
  /** Knocked down (seconds left), reeling (seconds left), out for good. */
  down: number;
  stagger: number;
  out: boolean;
  lie: number;
  landed: boolean;
  vx: number;
  vy: number;
  vz: number;
  hipY: number;
  ori: THREE.Quaternion;
  w: THREE.Vector3;
  rewarded: boolean;
  /** Seconds to the next look at the ground under him. */
  groundT: number;
  /** >0: someone who mustn't be hit was in his line of fire: he steps sideways. */
  held: number;
  foe: Man | null;
}

export interface Group {
  kind: Kind;
  men: Man[];
  mode: Mode;
  t: number;
  /** The footway the leader follows. */
  edge: Edge;
  s: number;
  dir: 1 | -1;
  lat: number;
  avoid: number;
  avoidT: number;
  /** Who they're after: nobody, the player, a passer-by, the other gang. */
  after: 0 | 1 | 2 | 3;
  ped: Ped | null;
  rival: Group | null;
  /** The player started it. */
  provoked: boolean;
  /** Player hanging about / horn blasts / clear of them (s). */
  linger: number;
  horns: number;
  hornT: number;
  clear: number;
  /** Seconds before they'll start on anybody again, and before they pick on a passer-by. */
  cool: number;
  bully: number;
  /** Whether chance has been asked yet about picking on the player as he passes. */
  rolled: boolean;
  shout: number;
  backup: boolean;
}

export interface Suv {
  car: BuiltCar;
  root: THREE.Group;
  /** Its simple body, for far off. */
  distant: Distant | null;
  lamps: THREE.MeshStandardMaterial;
  on: boolean;
  /** run: getting away along `goals` (from `foe`, or from the player); it shoots back. */
  mode: 'roam' | 'tail' | 'chase' | 'run' | 'leave' | 'dead';
  /** Black (the gangsters in suits) or white (the goondas). */
  gang: 0 | 1;
  /** Who it is after, or running from: another gang's car (null: the player). */
  foe: Suv | null;
  goals: { x: number; z: number }[];
  /** In an event: stays however far off the player is, on his side or not, waiting for GO, and how much it takes to stop it (1: the usual). */
  keep: boolean;
  friend: boolean;
  held: boolean;
  tough: number;
  t: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  v: number;
  pitch: number;
  spin: number;
  /** Knocked: extra velocity and yaw rate dying away. */
  kx: number;
  kz: number;
  kw: number;
  route: number[] | null;
  ri: number;
  routeT: number;
  simId: number;
  body: Body2;
  /** How the guns see it. */
  target: GunTarget;
  /** The last knock between it and the player's car (m/s, before sharing), for tests. */
  lastHit: number;
  health: number;
  ramCd: number;
  reverse: number;
  stuck: number;
  /** Seconds it keeps to the roads after running into something. */
  roads: number;
  offX: number;
  offT: number;
  /** Shoving the car ahead out of the way: seconds left of it, and until the next. */
  barge: number;
  bargeCd: number;
  lateral: number;
  /** Road under it: half width and which side is left. */
  halfW: number;
  groundT: number;
  gy: number;
  lean: number;
  fire: number[];
  recoil: number[];
  j: Float32Array[];
  looks: Look[];
  rolled: boolean;
  horn: number;
  smoke: number;
  hidden: number;
  /** In water: how far down it sits (m), and for how long it has been in deep. */
  wet: number;
  flood: number;
}

/** The gang mark: a white skull on a dark disc with a coloured rim. */
export function skull(rim: string) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const disc = (x: number, y: number, r: number, f: string) => {
    g.fillStyle = f;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  };
  disc(64, 64, 62, rim);
  disc(64, 64, 52, '#120d0f');
  disc(64, 56, 30, '#fff');
  g.fillRect(48, 74, 32, 22);
  disc(52, 58, 8.5, '#120d0f');
  disc(76, 58, 8.5, '#120d0f');
  g.beginPath();
  g.moveTo(64, 68);
  g.lineTo(58, 78);
  g.lineTo(70, 78);
  g.fill();
  for (const x of [55, 63, 71]) g.fillRect(x, 84, 3, 12);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
