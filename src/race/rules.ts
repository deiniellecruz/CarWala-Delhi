import type { RaceNews, RaceSettings, Standing, TyreKind } from './types';

/**
 * The race's referee: laps, sectors, track limits, flags, penalties, order. Pure: it is told where each
 * car is (metres along the lap, metres off its middle) and says what follows, so the checks can run whole
 * races through it. Each game referees its own car; the host's also its bots.
 */

/** What the referee needs of the track. */
export interface Lap {
  readonly length: number;
  readonly sectors: readonly [number, number];
}

/** A car as seen this moment (the caller fills one object again and again). */
export interface Sight {
  /** Along the lap, 0..length, and its speed along it (m/s, negative when going the wrong way). */
  s: number;
  v: number;
  /** All four wheels past a white line. */
  off: boolean;
  /** Near enough to the road to stand in the way there. */
  inTheWay: boolean;
  /** Between the pit lane's two lines, and how fast the car goes. */
  pit: boolean;
  speed: number;
}

export const PENALTY = { jump: 5, limits: 5, pitSpeed: 5, noStop: 30, ramming: 5 } as const;
/** Seconds the others get to finish once the winner has. */
export const LAST_CALL = 60;
export const POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];
/** The lap's times are taken every so many metres, for the gaps between cars. */
const MARK = 60;

export interface Entry {
  id: number;
  /** Metres driven since the line, laps and all; negative on the grid. `best`: the furthest it has been. */
  gone: number;
  far: number;
  s: number;
  /** Laps done. */
  lap: number;
  /** Race time at which the current lap began. */
  lapStart: number;
  last: number;
  /** The last lap's time was not deleted. */
  lastCounts: boolean;
  best: number;
  /** Sector times of the lap being driven, of the last one, and the best of each. */
  sector: 0 | 1 | 2;
  sectorAt: number;
  splits: [number, number, number];
  bestSplits: [number, number, number];
  /** The current lap won't count (track limits). */
  invalid: boolean;
  /** Times over the limits. */
  limits: number;
  penalty: number;
  /** Of that, for a missed compulsory stop (the room adds this one itself). */
  fined: number;
  stops: number;
  /** Compounds used, as bits in the order of TYRES' names below. */
  used: number;
  tyre: TyreKind;
  tyreAge: number;
  pit: boolean;
  /** `parked`: seconds standing where others race; `stray`: seconds it has been somewhere the lap can't be. */
  parked: number;
  stray: number;
  wrong: number;
  state: Standing['state'];
  time: number;
  place: number;
  why: string;
  offT: number;
  offV: number;
  offPushed: boolean;
  fast: number;
  jumped: boolean;
  grid: number;
  pushed: number;
  rammed: number;
}

const DRY: TyreKind[] = ['soft', 'medium', 'hard'];
const bit = (t: TyreKind) => (t === 'soft' ? 1 : t === 'medium' ? 2 : t === 'hard' ? 4 : t === 'inter' ? 8 : 16);

export class Referee {
  readonly entries: Entry[] = [];
  private byId = new Map<number, Entry>();
  private marks: Float32Array;
  /** Race time when the first one finished, or Infinity. */
  won = Infinity;
  private finished = 0;
  /** Best lap of all, and whose. */
  fastest = Infinity;
  fastestBy = 0;
  /** Where a car stands on the track (m along the lap), one per car. */
  readonly yellow: { id: number; s: number }[] = [];
  private order: Entry[] = [];

  constructor(private lap: Lap, private set: Pick<RaceSettings, 'laps' | 'mustStop' | 'damage'>, private news: (n: RaceNews) => void = () => {}) {
    this.marks = new Float32Array(Math.ceil((set.laps * lap.length) / MARK) + 2).fill(Infinity);
  }

  get(id: number) {
    return this.byId.get(id);
  }

  /** Puts a car on the grid at `s` (m along the lap, just short of the line). */
  add(id: number, s: number, tyre: TyreKind): Entry {
    const L = this.lap.length, gone = s > L / 2 ? s - L : s;
    const e: Entry = {
      id, gone, far: gone, s, lap: 0, lapStart: 0, last: 0, lastCounts: true, best: 0, sector: 0, sectorAt: 0, splits: [0, 0, 0], bestSplits: [Infinity, Infinity, Infinity],
      invalid: false, limits: 0, penalty: 0, fined: 0, stops: 0, used: bit(tyre), tyre, tyreAge: 0, pit: false, parked: 0, stray: 0, wrong: 0, state: 'racing', time: 0, place: 0, why: '',
      offT: 0, offV: 0, offPushed: false, fast: 0, jumped: false, grid: gone, pushed: 99, rammed: 99,
    };
    this.entries.push(e);
    this.byId.set(id, e);
    this.order.push(e);
    return e;
  }

  drop(id: number) {
    const e = this.byId.get(id);
    if (!e) return;
    this.byId.delete(id);
    this.entries.splice(this.entries.indexOf(e), 1);
    this.order.splice(this.order.indexOf(e), 1);
    this.clearYellow(id);
  }

  penalise(e: Entry, seconds: number, why: Extract<RaceNews, { t: 'penalty' }>['why']) {
    if (e.state !== 'racing') return;
    e.penalty += seconds;
    this.news({ t: 'penalty', id: e.id, seconds, why });
  }

  /** The car was put somewhere (a reset): the jump in place is no driving. */
  moved(e: Entry, s: number) {
    const L = this.lap.length;
    let d = (s - e.s) % L;
    if (d > L / 2) d -= L;
    else if (d < -L / 2) d += L;
    // (A few metres on are given: the nearest clear spot may be just past the place. More counts as a short cut.)
    if (d < 30) {
      e.gone += d;
      e.s = s;
    }
    e.stray = e.wrong = e.offT = e.parked = 0;
  }

  /** It was hit just now: running wide after that is no offence. */
  bumped(id: number) {
    const e = this.byId.get(id);
    if (e) e.pushed = 0;
  }

  /** `by` drove into the back or side of another at `dv` m/s. */
  ramming(by: number, dv: number) {
    const e = this.byId.get(by);
    if (!e || dv < 9 || e.rammed < 12) return;
    e.rammed = 0;
    this.penalise(e, PENALTY.ramming, 'ramming');
  }

  /** On the grid before the lights are out: a car that has moved has jumped the start. */
  waiting(e: Entry, movedBy: number) {
    if (e.jumped || movedBy < 0.35) return;
    e.jumped = true;
    this.penalise(e, PENALTY.jump, 'jump start');
  }

  /** One car, one frame: `t` race time at its end (s), `dt` its length. */
  see(e: Entry, c: Sight, t: number, dt: number) {
    if (e.state !== 'racing') {
      e.s = c.s;
      if (e.state === 'out') this.standing(e, c, dt);
      return;
    }
    const L = this.lap.length;
    let d = (c.s - e.s) % L;
    if (d > L / 2) d -= L;
    else if (d < -L / 2) d += L;
    e.pushed += dt;
    e.rammed += dt;
    // Along the road as far as a car can have come. A bigger jump is a short cut across the infield:
    // nothing counts till it is back where it left (see `stray`).
    const reach = (c.off ? 70 : 14) + Math.abs(c.speed) * dt * 2;
    if (Math.abs(d) <= reach) {
      e.s = c.s;
      e.gone += d;
      e.stray = 0;
    } else e.stray += dt;
    if (e.gone > e.far) {
      const from = e.far;
      e.far = e.gone;
      this.passed(e, from, t, Math.max(1, c.v));
    }
    if ((e.state as Standing['state']) !== 'racing') return;

    // Going the wrong way.
    e.wrong = c.v < -3 && !c.pit ? e.wrong + dt : Math.max(0, e.wrong - dt * 3);
    this.standing(e, c, dt);

    // Track limits: all four wheels over the line and no slower for it.
    if (c.off && !c.pit) {
      if (e.offT === 0) {
        e.offV = c.speed;
        e.offPushed = e.pushed < 2;
      }
      e.offT += dt;
      if (e.pushed < 0.5) e.offPushed = true;
    } else if (e.offT > 0) {
      if (e.offT > 0.25 && c.speed > 14 && c.speed > e.offV * 0.93 && !e.offPushed && t > 6) this.limits(e);
      e.offT = 0;
    }

    // The pit lane.
    if (c.pit !== e.pit) {
      e.pit = c.pit;
      e.fast = 0;
    }
  }

  /** Over the limit between the pit lane's lines (`limit` m/s). */
  pitSpeed(e: Entry, speed: number, limit: number, dt: number) {
    if (e.fast < 0) return;
    e.fast = speed > limit + 1.7 ? e.fast + dt : 0;
    if (e.fast > 0.4) {
      e.fast = -1;
      this.penalise(e, PENALTY.pitSpeed, 'pit speed');
    }
  }

  private limits(e: Entry) {
    e.limits++;
    e.invalid = true;
    if (e.limits >= 3) this.penalise(e, PENALTY.limits, 'track limits');
  }

  /** A car that stands or crawls on or by the road: yellow flags there. */
  private standing(e: Entry, c: Sight, dt: number) {
    const stands = c.speed < 4 && c.inTheWay && !c.pit && e.gone > 0;
    e.parked = stands ? e.parked + dt : c.speed > 9 || c.pit || !c.inTheWay ? 0 : e.parked;
    const at = this.yellow.find((y) => y.id === e.id);
    if (e.parked > 1.5) {
      if (at) at.s = c.s;
      else {
        this.yellow.push({ id: e.id, s: c.s });
        this.news({ t: 'flag', flag: 'yellow', s: c.s });
      }
    } else if (at) this.clearYellow(e.id);
  }

  clearYellow(id: number) {
    const i = this.yellow.findIndex((y) => y.id === id);
    if (i < 0) return;
    const s = this.yellow[i].s;
    this.yellow.splice(i, 1);
    this.news({ t: 'flag', flag: 'green', s });
  }

  /** Whether yellow flags wave for a car at `s`: from 300 m before the trouble to just past it. */
  yellowAt(s: number, but = -1) {
    const L = this.lap.length;
    for (const y of this.yellow) if (y.id !== but && (((y.s - s) % L) + L) % L < 300) return true;
    return false;
  }

  /** New ground covered, from `from` to e.far: marks, splits, laps, the finish. */
  private passed(e: Entry, from: number, t: number, v: number) {
    const L = this.lap.length, far = e.far;
    if (far <= 0) return;
    /** When it was at `x`, between this frame and the last. */
    const at = (x: number) => t - (far - x) / v;
    for (let i = Math.max(0, Math.ceil(Math.max(0, from) / MARK)); i * MARK <= far && i < this.marks.length; i++) if (this.marks[i] === Infinity) this.marks[i] = at(i * MARK);
    // (More than one split at once only if the picture stood still for a while.)
    for (let guard = 0; guard < 6; guard++) {
      const next = e.lap * L + (e.sector === 2 ? L : this.lap.sectors[e.sector]);
      if (far < next) return;
      const when = at(next), split = when - e.sectorAt;
      e.splits[e.sector] = split;
      if (split < e.bestSplits[e.sector] && !e.invalid) e.bestSplits[e.sector] = split;
      e.sectorAt = when;
      if (e.sector < 2) {
        e.sector++;
        continue;
      }
      e.sector = 0;
      this.lapDone(e, when);
      if (e.state !== 'racing') return;
    }
  }

  private lapDone(e: Entry, when: number) {
    const time = when - e.lapStart;
    e.lap++;
    e.tyreAge++;
    e.last = time;
    e.lapStart = when;
    const counts = !e.invalid, best = counts && (e.best === 0 || time < e.best), fastest = counts && time < this.fastest;
    if (best) e.best = time;
    if (fastest) {
      this.fastest = time;
      this.fastestBy = e.id;
    }
    e.lastCounts = counts;
    e.invalid = false;
    this.news({ t: 'lap', id: e.id, lap: e.lap, time, best, fastest });
    // The distance is done, or somebody else has done it: this was its last lap.
    if (e.lap >= this.set.laps || when >= this.won) this.finish(e, when);
  }

  private finish(e: Entry, when: number) {
    if (this.set.mustStop && this.set.laps >= 5 && e.lap >= this.set.laps) {
      const dry = DRY.filter((k) => e.used & bit(k)).length, wet = (e.used & 24) !== 0;
      if (!e.stops || (!wet && dry < 2)) {
        e.fined = PENALTY.noStop;
        this.penalise(e, PENALTY.noStop, 'no stop');
      }
    }
    e.state = 'finished';
    e.time = when + e.penalty;
    this.won = Math.min(this.won, when);
    this.clearYellow(e.id);
    this.news({ t: 'finish', id: e.id, place: ++this.finished });
  }

  /** The winner's time, when the first finisher is in another game. */
  leaderHome(t: number) {
    this.won = Math.min(this.won, t);
  }

  /** Out of the race: retired, gave up. */
  out(e: Entry, why: string) {
    if (e.state !== 'racing') return;
    e.state = 'out';
    e.why = why;
    this.news({ t: 'out', id: e.id, why });
  }

  /** New tyres on. */
  stopped(e: Entry, tyre: TyreKind) {
    e.stops++;
    e.used |= bit(tyre);
    e.tyre = tyre;
    e.tyreAge = 0;
  }

  /** Once a frame, after all cars: time's up for those still out there. */
  clock(t: number) {
    if (t > this.won + LAST_CALL) for (const e of this.entries) if (e.state === 'racing') this.out(e, 'Out of time');
  }

  get over() {
    return this.entries.every((e) => e.state !== 'racing');
  }

  /** The order now (the same array every time). Finished first by time with penalties and laps, then by distance, those out last. */
  standings(): readonly Entry[] {
    const o = this.order;
    // (Nearly sorted already: insertion sort, no rubbish.)
    for (let i = 1; i < o.length; i++) {
      const e = o[i];
      let j = i - 1;
      while (j >= 0 && ahead(e, o[j])) {
        o[j + 1] = o[j];
        j--;
      }
      o[j + 1] = e;
    }
    for (let i = 0; i < o.length; i++) o[i].place = i + 1;
    return o;
  }

  /** Seconds since the leader was where this car is; whole laps down as a negative number. */
  gap(e: Entry, t: number) {
    const lead = this.order[0];
    if (!lead || e === lead) return 0;
    if (e.state === 'finished' && lead.state === 'finished') return e.lap < lead.lap ? e.lap - lead.lap : e.time - lead.time;
    const down = Math.floor((lead.gone - e.gone) / this.lap.length);
    if (down >= 1) return -down;
    const x = Math.max(0, e.gone) / MARK, i = Math.min(this.marks.length - 2, Math.floor(x)), a = this.marks[i], b = this.marks[i + 1];
    if (a === Infinity) return 0;
    return Math.max(0, t - (b === Infinity ? a : a + (b - a) * (x - i)));
  }

  /** A faster car, a lap or more up, right behind this one: blue flags. */
  blue(e: Entry) {
    if (e.state !== 'racing' || e.pit) return false;
    const L = this.lap.length;
    for (const o of this.entries) {
      if (o === e || o.state !== 'racing' || o.pit || o.gone - e.gone < L * 0.6) continue;
      const back = (o.gone - e.gone) % L, behind = L - back;
      if (behind < 45 || back < 6) return true;
    }
    return false;
  }
}

function ahead(a: Entry, b: Entry) {
  const ra = a.state === 'finished' ? 0 : a.state === 'racing' ? 1 : 2, rb = b.state === 'finished' ? 0 : b.state === 'racing' ? 1 : 2;
  if (ra !== rb) return ra < rb;
  if (ra === 0) return a.lap !== b.lap ? a.lap > b.lap : a.time < b.time;
  return a.gone > b.gone;
}

/** What a place is worth in coins: more for a longer race and a bigger field, and for stronger bots. */
export function prize(place: number, starters: number, laps: number, botSkill: 0 | 1 | 2, humans: number, finished: boolean, fastest: boolean) {
  if (!finished) return 0;
  const share = [1, 0.62, 0.42, 0.3, 0.23, 0.18, 0.14, 0.11, 0.09, 0.07][place - 1] ?? 0.05;
  const pot = (1500 + 900 * laps ** 0.85) * (0.4 + 0.06 * starters) * [0.75, 1, 1.4][botSkill] * (humans > 1 ? 1.2 : 1);
  return Math.round((pot * (starters < 2 ? 0.35 : share) + (fastest && starters > 1 ? 300 : 0)) / 10) * 10;
}
