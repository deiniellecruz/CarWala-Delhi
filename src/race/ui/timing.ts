import type { Standing } from '../types';

/**
 * Sector and lap clocks for everyone in the race, worked out from where they are (`standings`), with
 * crossings placed between two frames. Colours as on television: purple the best of anyone, green one's
 * own best, yellow slower. Also how far ahead of or behind your best lap you are, metre by metre.
 */
export type Mark = '' | 'purple' | 'green' | 'yellow';

interface Clock {
  lap: number;
  s: number;
  t: number;
  sector: 0 | 1 | 2;
  /** When this sector and this lap began. */
  from: number;
  lapFrom: number;
  best: [number, number, number];
}

/** One look at the lap clock every so many metres. */
const STEP = 25;

export class Timing {
  private clocks = new Map<number, Clock>();
  private best: [number, number, number] = [Infinity, Infinity, Infinity];
  /** Your sectors of the lap being driven (or just finished, for a few seconds): time and colour. */
  readonly sectors: { time: number; mark: Mark }[] = [0, 1, 2].map(() => ({ time: 0, mark: '' as Mark }));
  /** Race time until which the finished lap stays on show. */
  private hold = 0;
  private run: Float32Array;
  private ref: Float32Array | null = null;
  private refTime = Infinity;
  /** Seconds against your best lap at this point; null without one. */
  delta: number | null = null;
  lapFrom = 0;
  /** Which sector you are in, and since when. */
  sector: 0 | 1 | 2 = 0;
  sectorFrom = 0;
  /** This lap was cancelled, as of the last frame. */
  private dirty = false;

  constructor(private length: number, private splits: readonly [number, number], private me: number) {
    this.run = new Float32Array(Math.ceil(length / STEP) + 1);
  }

  update(t: number, list: readonly Standing[], invalid: boolean) {
    if (this.hold && t > this.hold) {
      this.hold = 0;
      // (Past the first split its new time has cleared them already.)
      if (this.clocks.get(this.me)?.sector === 0) this.clear();
    }
    for (const r of list) {
      let c = this.clocks.get(r.id);
      // (On the grid one stands before the line with 0 laps done: the first sector runs from the lights.)
      if (!c) this.clocks.set(r.id, (c = { lap: r.lap, s: r.s, t, sector: 0, from: 0, lapFrom: 0, best: [Infinity, Infinity, Infinity] }));
      if (r.state !== 'racing' && r.lap === c.lap) continue;
      const mine = r.id === this.me;
      if (r.lap > c.lap) {
        const way = r.s + this.length - c.s, at = way > 0 && way < 200 ? c.t + ((this.length - c.s) / way) * (t - c.t) : t;
        // (Whether it counted is what was said just before the line: now it is about the new lap.)
        if (c.sector === 2) this.done(c, 2, at, mine, this.dirty);
        if (mine) this.lapDone(at - c.lapFrom, this.dirty, t);
        c.lap = r.lap;
        c.sector = 0;
        c.from = c.lapFrom = at;
        if (mine) this.lapFrom = at;
      } else {
        // (Two in one step only after the picture stood still for a while; half a lap at once is a car being placed.)
        while (c.sector < 2) {
          const line = this.splits[c.sector as 0 | 1];
          if (c.s >= line || r.s < line || r.s - c.s > this.length / 2) break;
          const at = c.t + ((line - c.s) / (r.s - c.s)) * (t - c.t);
          this.done(c, c.sector, at, mine, invalid);
          c.sector = (c.sector + 1) as 1 | 2;
          c.from = at;
        }
      }
      if (mine) {
        this.sector = c.sector;
        this.sectorFrom = c.from;
        this.trace(t - c.lapFrom, r.s, c);
      }
      c.s = r.s;
      c.t = t;
    }
    this.dirty = invalid;
  }

  private done(c: Clock, i: 0 | 1 | 2, at: number, mine: boolean, invalid: boolean) {
    const time = at - c.from;
    if (time <= 0) return;
    const mark: Mark = time < this.best[i] ? 'purple' : time < c.best[i] ? 'green' : 'yellow';
    if (!(mine && invalid)) {
      this.best[i] = Math.min(this.best[i], time);
      c.best[i] = Math.min(c.best[i], time);
    }
    if (!mine) return;
    if (i === 0) {
      this.hold = 0;
      this.clear();
    }
    Object.assign(this.sectors[i], { time, mark: invalid ? 'yellow' : mark });
  }

  private clear() {
    for (const x of this.sectors) {
      x.time = 0;
      x.mark = '';
    }
  }

  private lapDone(time: number, invalid: boolean, t: number) {
    this.hold = t + 6;
    if (!invalid && time < this.refTime) {
      this.refTime = time;
      this.ref = this.run.slice();
    }
    this.run.fill(0);
    this.delta = null;
  }

  private trace(time: number, s: number, c: Clock) {
    const i = Math.floor(s / STEP);
    if (i <= 0 || i >= this.run.length || (c.sector === 0 && s > this.length * 0.9)) return;
    // Compared where a step begins, the same place on both laps.
    if (this.run[i]) return;
    this.run[i] = time;
    const was = this.ref?.[i];
    this.delta = was ? time - was : null;
  }

  drop(id: number) {
    this.clocks.delete(id);
  }
}
