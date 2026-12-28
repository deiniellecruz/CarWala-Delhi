import type { Game } from '../../game/Game';
import type { RaceLink } from '../link/types';
import type { Damage, PitPlan, RaceNews, Standing, TrackWeather } from '../types';

/**
 * What the race's screens read from the rest (circuit/Track, RaceSession): only the parts used here,
 * so the screens can be drawn and checked without a circuit or a server.
 */
export interface TrackLike {
  readonly length: number;
  readonly corners: { n: number; name: string; s: number; dir: 1 | -1 }[];
  readonly sectors: [number, number];
  at(s: number): { x: number; z: number; dx: number; dz: number };
  readonly pit: { enter: number; exit: number; length: number; at(u: number): { x: number; z: number } };
}

export interface SessionLike {
  readonly game: Game;
  readonly link: RaceLink;
  readonly circuit: { readonly track: TrackLike };
  readonly mine: {
    damage: Damage;
    plan: PitPlan;
    standing: Standing;
    /** Tow from the car ahead, 0..1. */
    slip: number;
    wrongWay: boolean;
    /** This lap won't count. */
    lapInvalid: boolean;
    /** Track-limits strikes so far. */
    limits: number;
    /** Seconds until the car is put back on the track (0: not asked for). */
    resetIn: number;
    weather: TrackWeather;
  };
  readonly pit: { stage: 'none' | 'lane' | 'box' | 'out'; seconds: number };
  /** Prize money won (paid already). */
  readonly prize: number;
  readonly watching: number | null;
  /**
   * The view behind the car (fx/Mirror.ts): drawn into the canvas where its frame is, in CSS pixels. `on`: as of this frame; `framed`:
   * in the driver's seat, whether the car has none of its own. */
  readonly mirror?: { readonly on: boolean; readonly framed?: boolean; place(x: number, y: number, w: number, h: number): void } | null;
  on(f: (n: RaceNews) => void): () => void;
  choose(p: Partial<PitPlan>): void;
  /** A stop is called for this lap (see RaceSession). */
  readonly called: boolean;
  callStop(): void;
  retire(): void;
  watch(dir: 1 | -1): void;
}
