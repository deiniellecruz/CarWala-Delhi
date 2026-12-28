import type { Racer, Standing, TyreKind } from '../types.ts';
import { FINISH_WAIT, NO_STOP, POINTS } from './entry.ts';
import type { Progress } from './types.ts';

/** Metres between the times kept for the gaps, and how far behind the line the grid may reach. */
const STEP = 40, BEHIND = 300;

interface Row {
  st: Standing;
  /** Metres raced: laps and metres into this one; below 0 on the grid. */
  dist: number;
  /** Race time of the newest report, of the last crossing of the line, and of the one before the current lap. */
  t: number;
  crossed: number;
  /** When it passed each STEP metres. */
  passed: Float32Array;
  filled: number;
  used: number;
  stopLap: number;
  wasIn: boolean;
}
const TYRE_BIT: Record<TyreKind, number> = { soft: 1, medium: 2, hard: 4, inter: 8, wet: 16 };

/**
 * Keeps the order, the gaps and the finish of a race. The server has the same thing in Rust (circuit.rs), where the
 * reports are checked too; here they come from our own game, so they are believed.
 */
export class Board {
  private rows: Row[] = [];
  private byId = new Map<number, Row>();
  /** Race time at which the winner crossed the line; Infinity until then. */
  won = Infinity;
  fastest = 0;
  readonly list: Standing[] = [];
  readonly length: number;
  readonly laps: number;
  private mustStop: boolean;

  constructor(grid: readonly Racer[], length: number, laps: number, mustStop: boolean) {
    this.length = length;
    this.laps = laps;
    this.mustStop = mustStop;
    const bins = Math.ceil((laps * length + BEHIND) / STEP) + 4;
    grid.forEach((r, i) => {
      const st: Standing = { id: r.id, lap: 0, s: 0, gap: 0, last: 0, best: 0, tyre: r.tyre, tyreAge: 0, stops: 0, inPit: false, penalty: 0, state: 'racing', time: 0 };
      const row: Row = { st, dist: -8 * (i + 1), t: 0, crossed: 0, passed: new Float32Array(bins), filled: 0, used: TYRE_BIT[r.tyre], stopLap: 0, wasIn: false };
      this.rows.push(row);
      this.byId.set(r.id, row);
      this.list.push(st);
    });
  }

  get(id: number) {
    return this.byId.get(id)?.st;
  }

  /** `t`: race time of the report. */
  report(id: number, p: Progress, t: number) {
    const r = this.byId.get(id);
    if (!r) return;
    const st = r.st;
    st.penalty = Math.max(st.penalty, p.penalty);
    if (st.state !== 'racing') {
      if (st.state === 'finished') st.time = r.crossed + this.fine(r);
      return;
    }
    // Near the line the lap count and the metres may change a frame apart: take the reading closest to the last one.
    let d = p.lap * this.length + p.s;
    if (p.s > this.length - BEHIND && Math.abs(d - this.length - r.dist) < Math.abs(d - r.dist)) d -= this.length;
    else if (p.s < BEHIND && Math.abs(d + this.length - r.dist) < Math.abs(d - r.dist)) d += this.length;
    this.pass(r, d, t);
    r.dist = d;
    r.t = t;
    st.s = p.s;
    if (p.tyre !== st.tyre) {
      st.tyre = p.tyre;
      r.stopLap = st.lap;
      r.used |= TYRE_BIT[p.tyre];
    }
    st.inPit = p.pit;
    const stops = p.stops ?? st.stops + (r.wasIn && !p.pit ? 1 : 0);
    if (stops > st.stops) {
      st.stops = stops;
      r.stopLap = p.lap;
    }
    r.wasIn = p.pit;
    if (p.lap > st.lap) {
      const took = p.lapTime ?? t - r.crossed;
      st.last = took;
      if (p.lapTime !== undefined && (!st.best || took < st.best)) st.best = took;
      if (st.best && (!this.fastest || st.best < this.fastest)) this.fastest = st.best;
      r.crossed = t;
      st.lap = p.lap;
      if (st.lap >= this.laps && t < this.won) this.won = t;
    }
    st.tyreAge = Math.max(0, st.lap - r.stopLap);
    if (p.state === 'out') st.state = 'out';
    // The flag is out from the winner's crossing on: everyone's race ends the next time they cross the line (or just did).
    if (this.won < Infinity) for (const o of this.rows) if (o.st.state === 'racing' && o.st.lap > 0 && o.crossed >= this.won) this.finish(o, o.crossed);
  }

  private fine(r: Row) {
    const dry = r.used & 7, wet = r.used & 24;
    const ok = !this.mustStop || (r.st.stops > 0 && (wet !== 0 || (dry & (dry - 1)) !== 0));
    return r.st.penalty + (ok ? 0 : NO_STOP);
  }

  private finish(r: Row, at: number) {
    r.crossed = at;
    r.st.state = 'finished';
    r.st.time = at + this.fine(r);
    r.dist = r.st.lap * this.length;
  }

  /** Notes when `r` went past each mark on its way from its last reading to `d`. */
  private pass(r: Row, d: number, t: number) {
    const to = Math.min(r.passed.length - 1, Math.floor((d + BEHIND) / STEP)), span = d - r.dist;
    for (; r.filled <= to; r.filled++) {
      const f = span > 0 ? Math.min(1, Math.max(0, (r.filled * STEP - BEHIND - r.dist) / span)) : 1;
      r.passed[r.filled] = r.t + (t - r.t) * f;
    }
  }

  private timeAt(r: Row, d: number) {
    const k = (d + BEHIND) / STEP, i = Math.floor(k);
    if (i < 0) return 0;
    if (i + 1 < r.filled) return r.passed[i] + (r.passed[i + 1] - r.passed[i]) * (k - i);
    // Past the last mark: between that and where it is now.
    const last = r.filled - 1, from = last * STEP - BEHIND;
    return last < 0 || r.dist <= from ? r.t : r.passed[last] + (r.t - r.passed[last]) * Math.min(1, (d - from) / (r.dist - from));
  }

  /** Puts `list` in order and works out the gaps. Nothing is allocated. */
  sort(): Standing[] {
    this.rows.sort(ahead);
    const first = this.rows[0];
    this.rows.forEach((r, i) => {
      this.list[i] = r.st;
      const behind = first.dist - r.dist;
      r.st.gap = r === first ? 0
        : behind >= this.length ? -Math.floor(behind / this.length)
        : r.st.state === 'finished' && first.st.state === 'finished' ? Math.max(0, r.st.time - first.st.time)
        : Math.max(0, r.t - this.timeAt(first, r.dist));
    });
    return this.list;
  }

  /**
   * Whether the race is over at `t`: nobody is still going, the rest ran out of time, or (`people`: ids) no person is
   * still driving and at least one has finished, in which case the bots are placed by their pace so far.
   */
  over(t: number, people: (id: number) => boolean): 'no' | 'done' | 'estimate' | 'late' {
    let going = false, person = false, home = false;
    for (const r of this.rows) {
      going ||= r.st.state === 'racing';
      if (!people(r.st.id)) continue;
      person ||= r.st.state === 'racing';
      home ||= r.st.state === 'finished' && t > r.crossed + 3;
    }
    return !going ? 'done' : t > this.won + FINISH_WAIT ? 'late' : !person && home ? 'estimate' : 'no';
  }

  /** The final order. Those still going are out, or (`estimate`) placed where their pace would have put them. */
  close(estimate: boolean, t: number): Standing[] {
    if (estimate) {
      // Nobody at the distance yet: the one who would have been there first ends it.
      const eta = (r: Row, d: number) => t + Math.max(0, d - r.dist) / Math.max(5, r.dist / Math.max(1, r.t));
      let won = this.won;
      if (won === Infinity) for (const r of this.rows) if (r.st.state === 'racing') won = Math.min(won, eta(r, this.laps * this.length));
      for (const r of this.rows) {
        if (r.st.state !== 'racing') continue;
        let lap = r.st.lap + 1;
        while (lap < this.laps && eta(r, lap * this.length) < won) lap++;
        const at = eta(r, lap * this.length);
        r.st.lap = lap;
        this.finish(r, at);
      }
    } else for (const r of this.rows) if (r.st.state === 'racing') r.st.state = 'out';
    return this.sort().map((s) => ({ ...s }));
  }
}

const RANK = { finished: 0, racing: 0, out: 1 } as const;
const ahead = (a: Row, b: Row) =>
  RANK[a.st.state] - RANK[b.st.state] || (a.st.state === 'finished' && b.st.state === 'finished' ? b.st.lap - a.st.lap || a.st.time - b.st.time : b.dist - a.dist);

/** Points for the final order: places, and one for the fastest lap of those who finished. */
export function award(results: readonly Standing[], points: Map<number, number>) {
  let fast: Standing | null = null;
  results.forEach((s, i) => {
    points.set(s.id, (points.get(s.id) ?? 0) + (s.state === 'finished' ? POINTS[i] ?? 0 : 0));
    if (s.state === 'finished' && s.best > 0 && (!fast || s.best < fast.best)) fast = s;
  });
  if (fast) points.set((fast as Standing).id, (points.get((fast as Standing).id) ?? 0) + 1);
}
