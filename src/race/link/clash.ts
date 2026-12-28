/**
 * One crash, two games that each work it out for themselves, and both must feel the same one.
 *
 * Each side feels its own contacts at once, as its physics finds them, and tells the other what it gave. Whatever order
 * the contacts and the news come in, both sides then hold the same two sums: what A reckons and what B reckons. The larger
 * one is the crash. A side that has felt less gets the rest; one that has felt more (the news came first, its own contact
 * after) gets the surplus back. So both cars end up with the same push in opposite directions.
 *
 * Each page's physics runs its own car against a box that doesn't give way, so a hard crash comes out up to twice too hard.
 * What a side reckons is therefore cut to what the two weights and the speed they met at can explain (`ceiling`). The cut
 * figure is the one that is told, and what the car felt above it is given back: never felt on one side and lost on the other.
 *
 * Which contacts are one crash goes by the server's clock, not by when the news arrived: anything less than GAP apart is
 * joined, and late news that closes the gap between two crashes makes one of them, here as there.
 */
import type { Vec3 } from './types.ts';

type V = [number, number, number];

/** Contacts between two cars closer together than this are one crash; how often a lasting one is told; how long late news still finds its crash (ms). */
const GAP = 400, TELL = 90, KEEP = 5000;
/** Leftovers under this part of the crash aren't worth a nudge. */
const SMALL = 0.03;
/** Two cars that rub along (contact for longer than RUB) get a surplus back once they are apart for QUIET, not at every touch (ms). */
const RUB = 150, QUIET = 100;
/** Unless it is a big one (m/s for the lighter car). */
const BIG = 3;
/** Two crashes this close in strength count as equally hard: then the car with the lower slot is believed, on both pages. */
const EVEN = 0.02;

/**
 * The hardest push (N s) one crash can be between two vehicles of these weights (kg) that met at `closing` m/s, after `ms` of contact:
 * the bounce of steel on steel (1.3 times the speed they met at, shared out by weight) and a little for what the eye doesn't see, never
 * over 40 m/s for the lighter one; and what an engine pushes on top while they stay together. The server's limit (45 m/s) is well above.
 */
export function ceiling(a: number, b: number, closing: number, ms = 0) {
  const light = Math.min(a, b);
  return light * (Math.min(40, (1.3 * closing * Math.max(a, b)) / (a + b) + 6) + (15 * ms) / 1000);
}

interface Clash {
  /** First and last contact, by either side. */
  from: number;
  to: number;
  /** First and last contact found here. */
  began: number;
  touched: number;
  /** The two weights (kg), and the highest speed they met at (m/s). */
  weights: readonly [number, number];
  closing: number;
  /** What my car gave the other by my reckoning (uncut), what the other gave mine by its own, and what mine has felt. */
  gave: V;
  got: V;
  felt: V;
  /** What the other side has been told in all, when, and the first contact since. */
  told: V;
  since: number;
  toldAt: number;
  point: V;
}

const len = (v: Vec3) => Math.hypot(v[0], v[1], v[2]);
const add = (a: V, b: Vec3, k = 1) => {
  for (let i = 0; i < 3; i++) a[i] += b[i] * k;
};

export interface ClashOut {
  /** To the other side; false when it can't be sent now. `t`: time of the first contact (server's clock, ms), `span` to the last. */
  tell(mine: number, other: number, impulse: Vec3, point: Vec3, t: number, span: number): boolean;
  /** My car gets this on top of what it has felt. */
  feel(mine: number, other: number, impulse: Vec3, point: Vec3): void;
}

export class Clashes {
  private pairs = new Map<number, Clash[]>();
  private out: ClashOut;

  constructor(out: ClashOut) {
    this.out = out;
  }

  clear() {
    this.pairs.clear();
  }

  /** My car touched the other and gave it this. `weights`: the two, kg; `closing`: how fast they moved against each other just before, m/s. */
  contact(mine: number, other: number, impulse: Vec3, point: Vec3, now: number, weights: readonly [number, number], closing: number) {
    const c = this.find(mine, other, now, now);
    c.weights = weights;
    c.closing = Math.max(c.closing, closing);
    c.since = Math.min(c.since, now);
    c.began = Math.min(c.began, now);
    c.touched = now;
    add(c.gave, impulse);
    add(c.felt, impulse, -1);
    c.point = [point[0], point[1], point[2]];
    this.pass(c, mine, other, now);
    this.settle(c, mine, other, now);
  }

  /** The other side says it gave my car this, between `t` and `t + span`. */
  news(mine: number, other: number, impulse: Vec3, point: Vec3, t: number, span: number, now: number) {
    const to = Math.max(now - KEEP, Math.min(now + 200, t + span)), c = this.find(mine, other, Math.max(now - KEEP, Math.min(to, t)), to);
    add(c.got, impulse);
    c.point = [point[0], point[1], point[2]];
    this.settle(c, mine, other, now);
  }

  /** Now and then: tells what is untold, settles what had to wait, forgets what is long over. */
  beat(now: number) {
    for (const [k, list] of this.pairs) {
      for (let i = list.length - 1; i >= 0; i--) {
        const c = list[i];
        this.pass(c, k >> 4, k & 15, now);
        this.settle(c, k >> 4, k & 15, now);
        if (now - c.to > KEEP) list.splice(i, 1);
      }
      if (!list.length) this.pairs.delete(k);
    }
  }

  /** The crash that has contacts near this span, made longer by it; a new one if there is none. */
  private find(mine: number, other: number, from: number, to: number): Clash {
    const k = mine * 16 + other;
    let list = this.pairs.get(k);
    if (!list) this.pairs.set(k, (list = []));
    let c: Clash | null = null;
    // Joining two makes a longer one, which may reach a third: until nothing is near any more.
    for (let i = 0; i < list.length; ) {
      const o = list[i];
      if (o === c || from - o.to > GAP || o.from - to > GAP) {
        i++;
        continue;
      }
      from = Math.min(from, o.from);
      to = Math.max(to, o.to);
      if (c) {
        join(c, o);
        list.splice(i, 1);
      } else c = o;
      i = 0;
    }
    if (!c) list.push((c = { from, to, began: Infinity, touched: -Infinity, gave: [0, 0, 0], weights: [0, 0], closing: 0, got: [0, 0, 0], felt: [0, 0, 0], told: [0, 0, 0], since: Infinity, toldAt: -Infinity, point: [0, 0, 0] }));
    c.from = from;
    c.to = to;
    return c;
  }

  private pass(c: Clash, mine: number, other: number, now: number) {
    if (now - c.toldAt < TELL || c.touched === -Infinity) return;
    const d = reckoned(c);
    add(d, c.told, -1);
    const from = Math.min(c.since, c.touched);
    if (len(d) < 1 || !this.out.tell(mine, other, d, c.point, from, c.touched - from)) return;
    add(c.told, d);
    c.since = Infinity;
    c.toldAt = now;
  }

  private settle(c: Clash, mine: number, other: number, now: number) {
    const gave = reckoned(c), a = len(gave), b = len(c.got), size = Math.max(a, b), ours = Math.abs(a - b) < size * EVEN ? mine < other : a > b;
    const d: V = ours ? [-gave[0], -gave[1], -gave[2]] : [c.got[0], c.got[1], c.got[2]];
    add(d, c.felt, -1);
    const off = len(d);
    if (off <= Math.max(1, size * SMALL)) return;
    if (size < len(c.felt) && off < BIG * Math.min(...c.weights) && c.touched - c.began > RUB && now - c.touched < QUIET) return;
    add(c.felt, d);
    this.out.feel(mine, other, d, c.point);
  }
}

/** What my car gave the other, cut to what the crash can have been. */
function reckoned(c: Clash): V {
  const size = len(c.gave), most = size ? ceiling(c.weights[0], c.weights[1], c.closing, c.touched - c.began) : 0, k = size > most ? most / size : 1;
  return [c.gave[0] * k, c.gave[1] * k, c.gave[2] * k];
}

function join(c: Clash, o: Clash) {
  if (o.weights[0]) c.weights = o.weights;
  c.closing = Math.max(c.closing, o.closing);
  c.since = Math.min(c.since, o.since);
  add(c.gave, o.gave);
  add(c.got, o.got);
  add(c.felt, o.felt);
  add(c.told, o.told);
  c.began = Math.min(c.began, o.began);
  c.touched = Math.max(c.touched, o.touched);
  c.toldAt = Math.max(c.toldAt, o.toldAt);
}
