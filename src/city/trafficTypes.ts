/** What the traffic is made of: how each kind of vehicle drives, what it weighs, where it may appear, an agent. The rules are in Traffic.ts. */
import type { Edge, RoadGraph } from '../world/delhi/RoadGraph';
import type { Walk } from './herd';
import type { Drawn } from './vehicles';
import type { Idm } from './trafficPath';

/** Per-kind behaviour: top speed (m/s), acceleration, braking, how much it weaves. */
export const BEHAVIOUR: Record<string, { vmax: number; acc: number; dec: number; weave: number; cap: number }> = {
  car: { vmax: 13, acc: 2.6, dec: 7, weave: 0.4, cap: 18 },
  hatch: { vmax: 13.5, acc: 2.8, dec: 7, weave: 0.6, cap: 18 },
  suv: { vmax: 13, acc: 2.4, dec: 6.5, weave: 0.4, cap: 10 },
  mpv: { vmax: 12.5, acc: 2.2, dec: 6.5, weave: 0.35, cap: 8 },
  van: { vmax: 11, acc: 1.8, dec: 6, weave: 0.7, cap: 10 },
  taxi: { vmax: 13, acc: 2.6, dec: 7, weave: 0.5, cap: 8 },
  auto: { vmax: 10, acc: 2.0, dec: 6, weave: 1.0, cap: 30 },
  erick: { vmax: 5.5, acc: 1.2, dec: 4, weave: 0.6, cap: 22 },
  bus: { vmax: 10, acc: 1.2, dec: 5, weave: 0.2, cap: 8 },
  tempo: { vmax: 9, acc: 1.6, dec: 5, weave: 0.4, cap: 10 },
  bike: { vmax: 14, acc: 3.2, dec: 8, weave: 1.6, cap: 40 },
  cyclerick: { vmax: 3.2, acc: 0.8, dec: 3, weave: 0.4, cap: 20 },
  thela: { vmax: 1.2, acc: 0.6, dec: 2, weave: 0.2, cap: 12 },
  cow: { vmax: 0.35, acc: 0.3, dec: 1, weave: 0, cap: 10 },
  dog: { vmax: 1.4, acc: 1, dec: 3, weave: 0.3, cap: 10 },
  /** Golgappa cart parked at the kerb: never moves. */
  chaat: { vmax: 0, acc: 0, dec: 5, weave: 0, cap: 8 },
};

/**
 * Mass with driver and typical load (kg). Kinds lighter than LIGHT_KG are not
 * physics walls: the game resolves their hits itself as a momentum exchange,
 * so a bike or a cart gets thrown and the car only loses its share of speed.
 */
export const MASS: Record<string, number> = {
  car: 1150, hatch: 980, suv: 1750, mpv: 1800, van: 920, taxi: 1150, bus: 12000, tempo: 1900,
  auto: 520, erick: 560, bike: 190, cyclerick: 190, thela: 260, chaat: 220, cow: 380, dog: 22,
};
export const LIGHT_KG = 700;
/** Kinds that fall onto their side when hit hard enough, and the Δv (m/s) that does it. */
export const TIPS: Record<string, number> = { bike: 1.8, cyclerick: 2.2, thela: 3, chaat: 3, auto: 6.5, erick: 5.5, cow: 5, dog: 2 };
export const G = 9.81;
/** Rolling resistance of a vehicle being pushed along, brakes off (g); a bus holds its ground. */
export const roll = (m: number) => (m > 5000 ? 0.06 : 0.02);
/** Animals wander, stand about, ignore junction etiquette and never honk. */
export const ANIMAL = new Set(['cow', 'dog']);
/** Allowed on pedestrianised streets. */
export const PED_OK = new Set(['cyclerick', 'thela', 'erick', 'cow', 'dog']);
/** Can be a rough driver. */
export const MEAN_KINDS = new Set(['car', 'hatch', 'suv', 'mpv', 'van', 'taxi', 'auto', 'bike', 'tempo']);
/** Share of those that drive rough (speeding, weaving, tailgating, jumping junctions). */
export const MEAN_SHARE = 0.22;
/** Have a driver's door to open in a row. */
export const DOOR_KINDS = new Set(['car', 'hatch', 'suv', 'mpv', 'van', 'taxi']);
/** Have hazard lamps. */
export const HAZARD_KINDS = new Set(['car', 'hatch', 'suv', 'mpv', 'van', 'taxi', 'tempo', 'bus', 'auto', 'erick']);
/** Drivers who get out and argue. */
export const FIGHT_KINDS = new Set(['car', 'hatch', 'suv', 'mpv', 'van', 'taxi', 'tempo', 'bus', 'auto', 'erick', 'bike']);
/** Lateral grip for turns (m/s²). */
export const TURN_G: Record<string, number> = { bus: 1.6, tempo: 2.0, erick: 1.8, cyclerick: 1.2, bike: 3.6 };

/** Which kinds use which roads, with weights. */
export const MIX_CACHE = new Map<string, [string, number][]>();
export function mixFor(e: Edge): [string, number][] {
  const key = e.pedestrian ? 'p' : e.cls === 'motorway' ? 'm' : `r${Math.min(3, e.rank)}`;
  let m = MIX_CACHE.get(key);
  if (!m) MIX_CACHE.set(key, (m = splitCars(baseMix(e))));
  return m;
}

/** "car" in the road mixes is shared out between sedans, hatches, SUVs and vans. */
export function splitCars(mix: [string, number][]): [string, number][] {
  return mix.flatMap(([k, w]): [string, number][] =>
    k === 'car' ? [['car', w * 0.28], ['hatch', w * 0.36], ['suv', w * 0.14], ['mpv', w * 0.1], ['van', w * 0.12]] : [[k, w]]);
}

export function baseMix(e: Edge): [string, number][] {
  if (e.pedestrian) return [['cyclerick', 4], ['thela', 3], ['erick', 2], ['cow', 0.6], ['dog', 1], ['chaat', 0.8]];
  // Expressways: motor traffic only, no carts and no cattle.
  if (e.cls === 'motorway') return [['car', 8], ['bike', 2], ['taxi', 1.6], ['bus', 1.1], ['tempo', 1.6], ['auto', 0.5]];
  if (e.rank <= 1) return [['bike', 4], ['erick', 3], ['cyclerick', 2.5], ['thela', 1.6], ['auto', 1.5], ['car', 1.5], ['cow', 0.7], ['tempo', 0.5], ['dog', 0.8], ['chaat', 0.6]];
  if (e.rank === 2) return [['car', 4], ['bike', 4], ['auto', 3], ['erick', 1.5], ['cyclerick', 1], ['tempo', 1], ['cow', 0.4], ['thela', 0.5], ['taxi', 0.5], ['dog', 0.4], ['chaat', 0.3]];
  return [['car', 6], ['bike', 4], ['auto', 3], ['bus', 0.8], ['tempo', 1], ['taxi', 0.6], ['erick', 0.6], ['cow', 0.25], ['dog', 0.15]];
}

/** A junction being crossed: the first vehicle in, and any following it from the same road. */
export interface Hold {
  a: Agent;
  from: Edge;
  dir: number;
  t: number;
  n: number;
}

export interface Agent {
  id: number;
  kind: string;
  slot: number;
  /** Animals only: the walk their model is posed from. */
  walk: Walk | null;
  /** What drawing remembers of it (see vehicles.ts). */
  draw: Drawn;
  half: [number, number, number];
  color: number;
  /** The map whose roads it drives, and where that map sits (its coordinates + off = the game's). */
  g: RoadGraph;
  offX: number;
  offZ: number;
  /** Route: the road it came from, the one it is on (s along it, travelling dir), the one it takes next. */
  edge: Edge;
  s: number;
  dir: 1 | -1;
  prev: Edge | null;
  prevDir: 1 | -1;
  next: Edge | null;
  nextDir: 1 | -1;
  /** How the current road ends: 0 a junction onto `next`, 1 a U-turn, 2 a seam into the next map. */
  endKind: 0 | 1 | 2;
  /** Smoothing window at the start and end of this road (m), and the speed for the turn at its end. */
  r0: number;
  r1: number;
  vTurn: number;
  /** Lane on the next road (so the car lines up through the turn). */
  nextHome: number;
  /** Offset from the centre line, left of travel (m), its rate, where it is heading and its usual lane. */
  lat: number;
  latV: number;
  latTarget: number;
  latHome: number;
  speed: number;
  vmax: number;
  idm: Idm;
  /** Drawn pose. */
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Drawn pose minus the route's pose: picked up when the route jumps (a rejoin, a hop), driven out over a few metres. */
  cx: number;
  cz: number;
  cyaw: number;
  /** Shortening and curvature of the drawn line here, so the car keeps its speed round corners. */
  k: number;
  curv: number;
  blocked: number;
  stun: number;
  honkCd: number;
  nearCd: number;
  simId: number;
  /** Removed (or to be removed once out of sight). */
  gone?: boolean;
  hold: Hold | null;
  holdNode: number;
  /** Seconds this cow keeps standing still. */
  idle: number;
  /** (Animals) how long a car has stood waiting right next to it (s). */
  crowded: number;
  /** >0: knocked off its path by a hit, sliding and spinning (seconds left before it may recover). */
  knock: number;
  kvx: number;
  kvz: number;
  /** Yaw rate while knocked, rad/s. */
  kspin: number;
  /** Roll onto its side (rad) and where it is heading. */
  tip: number;
  tipTo: number;
  /** Seconds since the player last hit it (stops double-counting a contact). */
  hitAge: number;
  /** Seconds left of being pushed along by the player's car (its brakes give). */
  lean: number;
  /** Rough driver: speeds, weaves, tailgates, jumps junctions, sometimes crashes. */
  mean: boolean;
  /** Going through the next junction whoever holds it. */
  jump: boolean;
  /** Seconds of not seeing what is ahead (a crash about to happen), and what it won't see. */
  blind: number;
  blindOn: Agent | null;
  blindPlayer: boolean;
  /** U-turn: angle so far (−1 = not turning), radius, start point, heading and lane. */
  ut: number;
  utR: number;
  utX: number;
  utY: number;
  utZ: number;
  utFx: number;
  utFz: number;
  utLat: number;
  /** Crashed: stopped with hazards for this long once it comes to rest. */
  crashed: boolean;
  wreck: number;
  /** Road rage: seconds left of the row (stopped, hazards, door open); waiting to start; with whom. */
  rage: number;
  ragePending: boolean;
  foe: Agent | null;
  ragePlayer: boolean;
  /** Next visibility check, and the last answer. */
  visT: number;
  seen: boolean;
  bumpCd: number;
  /** What it is waiting behind (agent id, −1 the player, 0 nothing), for how long, and seconds of squeezing past it. */
  lead: number;
  waitT: number;
  /** Metres still to go over a level crossing's tracks (0 or less: not on any). */
  overTracks: number;
  ghost: number;
  /** Seconds waiting behind an obstacle for oncoming traffic (the longer, the pushier). */
  obsWait: number;
  /**
   * Backing up: 0 no, 1 for `revOpp` in a head-on jam, 2 behind someone backing up, 3 aside,
   * waiting for it to pass, 4 a little, to give the stuck one ahead room to pull out.
   */
  rev: 0 | 1 | 2 | 3 | 4;
  revOpp: number;
  revT: number;
  /** Seconds face to face with something it can't get past. */
  jamT: number;
}

/** What the traffic needs to know about the player's car each frame. */
export interface PlayerBody {
  vx: number;
  vz: number;
  /** Half width and half length (m). */
  hw: number;
  hl: number;
  mass: number;
  /** What the engine is pushing with along the car's heading (N; negative in reverse). */
  push?: number;
}

/** A car driven by something else (a race rival): where it is and how it moves (m/s, world). */
export interface OtherBody {
  x: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
  hw: number;
  hl: number;
}

export interface TrafficEvents {
  honk(kind: string, x: number, z: number): void;
  bark(ev: 'hit' | 'nearMiss' | 'wrongWay' | 'fast' | 'honkedAt' | 'blocking' | 'cowHit' | 'dogHit' | 'thelaHit' | 'chaatHit', kind: string, x: number, z: number): void;
  nearMiss(a: Agent): void;
  thelaChase(x: number, z: number): void;
  /** The game resolved a hit on something light: an impulse (N·s) on the car at a point, and the car's Δv. */
  carImpulse(ix: number, iz: number, px: number, pz: number, dv: number): void;
  /** Two vehicles (or one and a wall) crashed here at this closing speed (m/s). */
  crash?(x: number, z: number, dv: number): void;
}

/** How far past the booms of a level crossing traffic must not appear (m). */
export const PAST_BOOM = 6;

/** A barrier over a road (a level crossing, a toll plaza). Its owner opens and shuts it; traffic obeys. */
export interface RoadGate {
  edge: number;
  /** Where vehicles stop (m along the road), and the direction of travel it is for. */
  s: number;
  dir: 1 | -1;
  shut: boolean;
  /** Fastest anyone goes through (m/s). */
  vmax: number;
  /** Tracks past the line to keep clear: nobody drives onto them without room to get off (m; 0: none). */
  beyond: number;
  /** The roads those tracks lie on (often others than the gate's own): nothing appears between s0 and s1 (PAST_BOOM outside the booms). A link between the carriageways is not for turning back over them. */
  tracks?: { edge: number; s0: number; s1: number; link?: boolean }[];
  /** Lanes between toll booths: offsets left of the centre line in travel direction. */
  lanes: number[] | null;
}

/** A map traffic can drive into across a seam: its roads, and where it sits. */
export interface NeighbourMap {
  graph: RoadGraph;
  frame: { x: number; z: number };
}

/** Spawn ring round the player (m); closer only while filling an empty city. */
export const SPAWN_MIN = 70;
export const SPAWN_MAX = 270;
export const FILL_MIN = 25;
/** Drawn in full within NEAR (m), simpler within MID, then as a few hundred triangles; shadows within SHADOW_FAR, and from this far outside the picture. */
export const NEAR = 30, MID = 80, SHADOW_FAR = 60, SHADOW_REACH = 8;
/** Out of sight and this far: removed. */
export const DESPAWN = 290;
/** In view but past this, a vehicle is a few hazy pixels: it may appear or go there. */
export const FAR_HIDE = 235;
export const PHYS_IN = 38;
export const PHYS_OUT = 46;
/** How long a row lasts (s), and the least time between two. */
export const RAGE_T = 22;
export const RAGE_GAP = 45;
export const SPAWN_CELL = 64;

/** Least smoothing window (m): rounds the corners inside a road even where no junction sets one. */
export const minWindow = (e: Edge) => Math.min(2.5, 0.45 * e.len);
export const skey = (x: number, z: number) => (Math.floor(x / SPAWN_CELL) + 2048) * 4096 + (Math.floor(z / SPAWN_CELL) + 2048);
