import { MAX_RACERS, type Phase, type RaceSettings, type Racer, type Standing } from '../types.ts';
import { award, Board } from './board.ts';
import { allowed, BOT_ID, cleanSettings, freeNumber, lineUp, LOAD_WAIT, settingsFrom, SWEEP, TRACK_LENGTH } from './entry.ts';
import type { CarFrame, LinkEvent, Progress, RaceLink, Seen } from './types.ts';

const NONE: Seen[] = [];
const ME = 1;

/** A race against bots with no server: this game is the host, and nobody else simulates a car. */
export class LocalLink implements RaceLink {
  readonly me = ME;
  readonly host = ME;
  readonly online = false;
  readonly code = null;
  readonly invite = null;
  readonly watching = false;
  readonly runsBots = true;
  readonly ping = 0;
  readonly connected = true;
  readonly startsIn = null;
  readonly chat: { from: string; text: string }[] = [];
  readonly points = new Map<number, number>();
  reason = '';
  phase: Phase = 'lobby';
  settings: RaceSettings;
  racers: Racer[];
  readonly left: ReadonlySet<number> = new Set();
  readonly ghosts: ReadonlySet<number> = new Set();
  seed = 1;
  grid: number[] = [];
  results: Standing[] = [];

  private hears = new Set<(what: LinkEvent) => void>();
  private changed = new Map<number, Partial<Racer>>();
  private board: Board | null = null;
  private sortedAt = -1;
  /** performance.now() at lights out; null while the countdown waits for the loading. */
  private zero: number | null = null;
  private lead = 0;
  private hold = 1;
  private pausedAt: number | null = null;
  private timer: ReturnType<typeof setInterval>;
  private loadBy = 0;
  private frame = new Map<number, CarFrame>();

  constructor(me: { name: string; car?: string; paint?: number }, settings: Partial<RaceSettings> = {}) {
    this.settings = settingsFrom(settings);
    const mine: Racer = { id: ME, name: me.name, bot: false, car: me.car ?? 'raftaar', paint: me.paint ?? 0xd62f2f, number: 1, tyre: 'soft', ready: false };
    this.racers = [mine];
    this.fill();
    this.timer = setInterval(() => this.tick(), 200);
  }

  now() {
    if (this.phase === 'lobby') return -SWEEP - 8;
    if (this.zero === null) return -this.lead;
    return ((this.pausedAt ?? performance.now()) - this.zero) / 1000;
  }

  lights() {
    return lightsAt(this.phase, this.now(), this.hold);
  }

  on(f: (what: LinkEvent) => void) {
    this.hears.add(f);
    return () => void this.hears.delete(f);
  }

  private tell(what: LinkEvent) {
    for (const f of [...this.hears]) f(what);
  }

  private fill() {
    this.racers = lineUp(this.settings, this.racers, ME);
    for (const r of this.racers) {
      const c = this.changed.get(r.id);
      if (c) Object.assign(r, c, c.car && !allowed(c.car, this.settings, this.racers[0].car) ? { car: r.car } : {});
    }
  }

  set(p: Partial<RaceSettings>) {
    if (this.phase !== 'lobby') return;
    this.settings = cleanSettings(this.settings, p);
    this.fill();
    this.tell('settings');
    this.tell('racers');
  }

  edit(p: Partial<Pick<Racer, 'car' | 'paint' | 'number' | 'tyre'>>, id = ME) {
    const r = this.racers.find((x) => x.id === id);
    if (!r || this.phase !== 'lobby') return;
    const q = { ...p };
    if (q.car !== undefined && !allowed(q.car, this.settings, id === ME ? q.car : this.racers[0].car)) delete q.car;
    if (q.number !== undefined) q.number = freeNumber(q.number, id, this.racers);
    if (id === ME) Object.assign(r, q);
    else this.changed.set(id, { ...this.changed.get(id), ...q });
    this.fill();
    this.tell('racers');
  }

  ready(on: boolean) {
    this.racers[0].ready = on;
    this.tell('racers');
    if (on) this.start();
  }

  start(same?: number[]) {
    if (this.phase !== 'lobby') return;
    this.seed = 1 + Math.floor(Math.random() * 0x7ffffffe);
    // First race: by lot. After that the last race's order turned round, as in many club races.
    const last = this.results.map((s) => s.id).reverse();
    const lot = new Map(this.racers.map((r) => [r.id, Math.random()]));
    this.grid = same ?? [...this.racers].sort((a, b) => (last.length ? place(last, a.id) - place(last, b.id) : 0) || lot.get(a.id)! - lot.get(b.id)!).map((r) => r.id).slice(0, MAX_RACERS);
    this.board = new Board(this.grid.map((id) => this.racers.find((r) => r.id === id)!), TRACK_LENGTH[this.settings.track], this.settings.laps, this.settings.mustStop);
    this.hold = 0.2 + Math.random() * 2.8;
    this.lead = SWEEP + 5 + this.hold;
    this.zero = null;
    this.pausedAt = null;
    this.loadBy = performance.now() + LOAD_WAIT * 1000;
    this.sortedAt = -1;
    this.phase = 'grid';
    this.tell('phase');
  }

  loaded() {
    if (this.phase !== 'grid' || this.zero !== null) return;
    this.zero = performance.now() + this.lead * 1000;
    if (this.pausedAt !== null) this.pausedAt = performance.now();
  }

  again(straight = false) {
    // Alone there is nobody to ask: a race still on is given up, and "restart" lines up the same grid.
    const same = straight && (this.phase === 'grid' || this.phase === 'race') ? this.grid : undefined;
    if (this.phase === 'race' && this.racers.every((r) => r.bot || this.board?.get(r.id)?.state !== 'racing')) this.end(true);
    if (this.phase === 'lobby') return;
    this.phase = 'lobby';
    this.racers[0].ready = false;
    this.board = null;
    this.frame.clear();
    this.fill();
    if (straight) return this.start(same);
    this.tell('phase');
    this.tell('racers');
  }

  private end(estimate: boolean) {
    this.results = this.board!.close(estimate, this.now());
    award(this.results, this.points);
    this.phase = 'results';
    this.tell('results');
    this.tell('phase');
  }

  private tick() {
    if (this.pausedAt !== null) return;
    if (this.phase === 'grid') {
      if (this.zero === null && performance.now() > this.loadBy) this.loaded();
      if (this.zero !== null && this.now() >= 0) {
        this.phase = 'race';
        this.tell('phase');
      }
    } else if (this.phase === 'race' && this.board) {
      const over = this.board.over(this.now(), (id) => id < BOT_ID);
      if (over !== 'no') this.end(over === 'estimate');
    }
  }

  pause(on: boolean) {
    if (on === (this.pausedAt !== null)) return;
    if (on) this.pausedAt = performance.now();
    else {
      if (this.zero !== null) this.zero += performance.now() - this.pausedAt!;
      this.loadBy += performance.now() - this.pausedAt!;
      this.pausedAt = null;
    }
  }

  progress(p: Progress, id = ME) {
    if (this.phase === 'grid' && this.zero !== null && this.now() >= 0) this.tick();
    if (this.phase === 'race' && this.pausedAt === null) this.board?.report(id, p, this.now());
  }

  get standings() {
    if (this.phase === 'results') return this.results;
    if (!this.board) return NO_ONE;
    // Ten times a second is plenty for a timing tower.
    if (this.sortedAt < 0 || Math.abs(this.now() - this.sortedAt) > 0.1) {
      this.board.sort();
      this.sortedAt = this.now();
    }
    return this.board.list;
  }

  send(state: CarFrame, id = ME) {
    this.frame.set(id, state);
  }

  frames() {
    return NONE;
  }

  last(id: number) {
    return this.frame.get(id) ?? null;
  }

  leave() {
    clearInterval(this.timer);
    this.reason = '';
    this.tell('closed');
    this.hears.clear();
  }

  say(text: string) {
    this.chat.push({ from: this.racers[0].name, text });
    this.tell('chat');
  }

  // Nobody else is here: the game settles its own crashes, and there is no one to remove or to watch over a socket.
  hit() {}
  onHit() {}
  kick() {}
  watch() {}
}

const NO_ONE: Standing[] = [];
/** Newcomers go to the back. */
const place = (order: number[], id: number) => (order.indexOf(id) + 1 || 99);

/** Five red lights, one a second, then `hold` seconds, then out. */
export const lightsAt = (phase: Phase, now: number, hold: number) =>
  phase === 'lobby' || phase === 'results' ? 0 : now >= 0 ? -1 : Math.max(0, Math.min(5, Math.floor(now + hold + 5)));
