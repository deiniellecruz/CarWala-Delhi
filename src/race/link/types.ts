import type { Phase, RaceSettings, Racer, Standing, TyreKind } from '../types.ts';

/** A car as the others need to see it. World metres; `wheels` and `lost` as in Damage. */
export interface CarFrame {
  x: number; y: number; z: number;
  qx: number; qy: number; qz: number; qw: number;
  vx: number; vy: number; vz: number;
  /** -1 (right) .. 1 (left), and 0..1. */
  steer: number; throttle: number; brake: number;
  rpm: number;
  /** PART bits that came off. */
  lost: number;
  /** FX bits. */
  fx: number;
  /** Index into TYRES. */
  tyre: number;
}
export const FX = { fire: 1, smoke: 2, locked: 4, sparks: 8, limiter: 16, rainLight: 32 } as const;
export const newFrame = (): CarFrame => ({ x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, vx: 0, vy: 0, vz: 0, steer: 0, throttle: 0, brake: 0, rpm: 0, lost: 0, fx: 0, tyre: 0 });

export type Vec3 = readonly [number, number, number];

/** Another car on the track. `drawnAt` is the race time `frame` stands for: far behind `now()` when nothing has come from it for a while. */
export interface Seen { id: number; frame: CarFrame; drawnAt: number }

export interface Progress {
  /** Laps done. */
  lap: number;
  s: number;
  /** With a new `lap`: how long it took. Leave it out when the lap's time was deleted (track limits): it then never counts as a best. */
  lapTime?: number;
  /** Fitted now. */
  tyre: TyreKind;
  pit: boolean;
  /** Seconds in all, without the 30 s for a missed stop: the link adds that itself at the finish. */
  penalty: number;
  /** 'out' retires the car. Finishing is worked out here (the leader at the distance, the rest on their next crossing), so 'racing' will do until `standings` says 'finished'. */
  state: 'racing' | 'finished' | 'out';
  /** Stops made. Left out: every trip through the pit lane counts as one. */
  stops?: number;
}

export type LinkEvent = 'racers' | 'settings' | 'phase' | 'results' | 'closed' | 'chat';

/**
 * A race room, the same alone (localLink) and online (onlineLink). Whoever holds it reads the state from the
 * properties and hears of changes through `on`.
 */
export interface RaceLink {
  readonly me: number;
  /** Who sets the race up. */
  readonly host: number;
  readonly online: boolean;
  /** The private room's code. */
  readonly code: string | null;
  /** A link that brings friends into this room (null alone). */
  readonly invite: string | null;
  readonly phase: Phase;
  readonly settings: RaceSettings;
  /** Lobby: everyone here and the bots that will fill the grid. From the grid on: who is in this race. */
  readonly racers: Racer[];
  /** Who has left this race for good. They stay in `racers` (for the names in the order and the results), but their cars must go: 'racers' fires. */
  readonly left: ReadonlySet<number>;
  /**
   * Cars nobody may touch, your own too: their driver has been gone for 5 s (or never came), and until they drive again and are clear
   * of the others. They stand where they were for up to 45 s: draw them see-through, no contact. Look whenever you need it.
   */
  readonly ghosts: ReadonlySet<number>;
  readonly seed: number;

  /** Ids in grid order, pole first (from the grid on). */
  readonly grid: readonly number[];
  /** Came in while a race was on: watching until the next one. */
  readonly watching: boolean;
  /** This client drives the bots now. It can change during a race (the one who did left, or hid the tab): 'racers' fires, take them over from `last(id)`. */
  readonly runsBots: boolean;
  /** Round trip to the server in ms, 0 alone. */
  readonly ping: number;
  /** False while a dropped connection is being picked up again (the car stays yours for 45 s). */
  readonly connected: boolean;
  /** Seconds until a public lobby starts by itself; null when it isn't counting. */
  readonly startsIn: number | null;
  /** Points so far in this room, by racer id. */
  readonly points: ReadonlyMap<number, number>;
  readonly chat: readonly { from: string; text: string }[];
  /** Why it closed, for 'closed'. */
  readonly reason: string;

  /** Race clock in s: 0 at lights out, negative before. It stands still until everyone has loaded. */
  now(): number;
  /** Red lights on right now, 0..5; -1 once they are out. */
  lights(): number;
  on(f: (what: LinkEvent) => void): () => void;

  /** Host only. */
  set(p: Partial<RaceSettings>): void;
  /** `id`: the host may also edit a bot. */
  edit(p: Partial<Pick<Racer, 'car' | 'paint' | 'number' | 'tyre'>>, id?: number): void;
  ready(on: boolean): void;
  /** Host only: go now, ready or not. */
  start(): void;
  /** Circuit and cars are on screen here. The countdown waits for everyone's (20 s at most). */
  loaded(): void;
  /** Host only: back to the lobby; `straight` skips it and lines up again. Also ends a race in which no person is still driving. */
  again(straight?: boolean): void;
  kick(id: number): void;
  leave(): void;
  say(t: string): void;
  /** Alone: stops the race clock. Online the race goes on. */
  pause(on: boolean): void;

  /** Own car, or bot `id` for whoever runs them. Call it every frame. */
  send(state: CarFrame, id?: number): void;
  /** The cars others simulate, as they are now. Nothing is allocated: use what you get before asking again. */
  frames(): Iterable<Seen>;
  /** The newest known pose of any car: one just taken over, one being watched, or your own after a reload (put it there, not on the grid). */
  last(id: number): CarFrame | null;
  /** The car the camera follows when it isn't your own, so that its surroundings come in full detail. null: your own. */
  watch(id: number | null): void;
  /** Call every frame for own car (and bots by id). */
  progress(p: Progress, id?: number): void;
  readonly standings: Standing[];
  readonly results: Standing[];
  /** Car `id` was hit by mine (or by bot `from`): the impulse it gets, N·s in world axes, and where. Every frame of a contact is fine. */
  hit(id: number, impulse: Vec3, point: Vec3, from?: number): void;
  /**
   * A car I simulate (`to`) gets this on top of what it has felt here: the other screen saw a harder crash. It can also be a push back,
   * when the news of the crash came before the contact itself: add these up as vectors, in both cases.
   */
  onHit(f: (from: number, impulse: Vec3, point: Vec3, to: number) => void): void;
}
