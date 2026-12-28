/**
 * What the parts of circuit racing say to each other. Plain data, no three.js: the headless checks use it too.
 *
 * `s` is metres along the lap from the start/finish line, 0..track.length, in race direction. `d` is metres from the
 * centre line, + to the left of the direction of travel. Times are seconds unless the name ends in Ms.
 */

export const MAX_RACERS = 10;

export type TyreKind = 'soft' | 'medium' | 'hard' | 'inter' | 'wet';
/** In the order the physics counts them (`sim.setRaceTyres`). */
export const TYRES: readonly TyreKind[] = ['soft', 'medium', 'hard', 'inter', 'wet'];
/** Sidewall colours, as in F1. */
export const TYRE_COLOR: Record<TyreKind, string> = { soft: '#e5352b', medium: '#f3c623', hard: '#f2f2f2', inter: '#39a845', wet: '#2f73d9' };

/** What the host sets in the lobby. */
export interface RaceSettings {
  track: 'buddh';
  laps: 1 | 3 | 5 | 10 | 20;
  /** crash: cars hit each other. ghost: they pass through (and no slipstream), as GTA's non-contact races. */
  contact: 'crash' | 'ghost';
  /** full: a wreck is slow and hard to hold, but always drives. light: the same, less of it, and no fires. off: looks only. */
  damage: 'full' | 'light' | 'off';
  weather: 'dry' | 'changeable' | 'rain' | 'storm';
  /** Hour of day at the start. */
  hour: 10 | 16 | 18.5 | 21;
  /** How fast tyres wear. auto: scaled to the laps, so that a stop is worth thinking about from 5 laps up. */
  wear: 'off' | 'real' | 'auto';
  /** Both a stop and two different dry compounds are needed (as in F1); off below 5 laps. */
  mustStop: boolean;
  /** Which vehicles may enter. */
  vehicles: 'any' | 'cars' | 'f1' | 'bikes' | 'same';
  /** Bots fill the grid up to this many starters (0: none). */
  fill: number;
  botSkill: 0 | 1 | 2;
  slipstream: boolean;
}

export const DEFAULT_SETTINGS: RaceSettings = {
  track: 'buddh', laps: 3, contact: 'crash', damage: 'full', weather: 'dry', hour: 16, wear: 'auto', mustStop: false, vehicles: 'any', fill: 10, botSkill: 0, slipstream: true,
};

/** Someone on the grid. `id` is the connection id online; bots have ids from 1_000_000 up. */
export interface Racer {
  id: number;
  name: string;
  bot: boolean;
  /** Vehicle id in cars/catalog.ts: anyone may take any of them, fully upgraded, owned or not. */
  car: string;
  /** Body colour, 0xrrggbb. */
  paint: number;
  /** 1..99, on the doors and the timing tower. */
  number: number;
  /** Fitted for the start. */
  tyre: TyreKind;
  ready: boolean;
}

export type Phase = 'lobby' | 'grid' | 'race' | 'results';

/** One racer's race so far, in finishing order when it is in a list. */
export interface Standing {
  id: number;
  /** Laps done. */
  lap: number;
  /** Metres into the lap. */
  s: number;
  /** Behind the leader, seconds (0 for the leader); laps down as a negative whole number. */
  gap: number;
  last: number;
  best: number;
  tyre: TyreKind;
  /** Laps on this set. */
  tyreAge: number;
  stops: number;
  inPit: boolean;
  /** Seconds added at the finish. */
  penalty: number;
  state: 'racing' | 'finished' | 'out';
  /** Race time with penalties, once finished. */
  time: number;
}

/** How bad each thing is, 0 fine .. 1 gone. Bits of `lost` are parts that came off. */
export interface Damage {
  front: number;
  rear: number;
  left: number;
  right: number;
  engine: number;
  /** See PART. */
  lost: number;
  fire: boolean;
}
export const PART = { frontWing: 1, rearWing: 2, bonnet: 4, bumperF: 8, bumperR: 16, doorL: 32, doorR: 64, mirrorL: 128, mirrorR: 256 } as const;
export const noDamage = (): Damage => ({ front: 0, rear: 0, left: 0, right: 0, engine: 0, lost: 0, fire: false });

/** Track weather at a moment (race/weather.ts works it out from the race's seed, the same for everyone). */
export interface TrackWeather {
  /** 0 dry .. 1 cloudburst. */
  rain: number;
  /** Water standing on the track off the racing line, mm (0..4). */
  water: number;
  /** Water on the line cars have dried, mm. */
  line: number;
  airTemp: number;
  trackTemp: number;
  /** Cloud 0..1 and wind m/s, for the sky. */
  cloud: number;
  wind: number;
}

/** What a driver does at a stop, chosen on the way in. */
export interface PitPlan {
  tyre: TyreKind;
  repair: boolean;
}

/** News from the race, for the HUD, the sound and the commentary lines. */
export type RaceNews =
  | { t: 'lights'; on: number }
  | { t: 'go' }
  | { t: 'lap'; id: number; lap: number; time: number; best: boolean; fastest: boolean }
  | { t: 'pit'; id: number; in: boolean; seconds?: number; tyre?: TyreKind }
  | { t: 'penalty'; id: number; seconds: number; why: 'jump start' | 'track limits' | 'pit speed' | 'no stop' | 'ramming' }
  | { t: 'flag'; flag: 'yellow' | 'green' | 'blue' | 'white' | 'chequered'; s?: number }
  | { t: 'out'; id: number; why: string }
  | { t: 'finish'; id: number; place: number };
