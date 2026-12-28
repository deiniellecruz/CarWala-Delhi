import { MAX_RACERS, type Phase, type RaceSettings, type Racer, type Standing } from '../types.ts';
import { DEFAULT_SETTINGS } from '../types.ts';
import { BOT_ID, SWEEP, WEIGHT } from './entry.ts';
import { lightsAt } from './local.ts';
import { Mover } from './smooth.ts';
import { newFrame, type CarFrame, type LinkEvent, type Progress, type RaceLink, type Seen, type Vec3 } from './types.ts';
import { Clashes } from './clash.ts';
import { DOWN, getCar, getStanding, got, PROGRESS, PROTOCOL, putCar, putHit, putProgress, STANDING, UP } from './wire.ts';

/** States a second for a car with others round it, for one alone, and for one standing. */
const NEAR_HZ = 30, FAR_HZ = 10, PARKED_HZ = 3;
/** Metres to the nearest car someone else drives from which on a car counts as alone. */
const ALONE = 180;
/** How long a dropped connection is tried again (the server keeps the car for 45 s), and the waits between tries (ms). */
const GIVE_UP = 45_000, TRIES = [150, 500, 1000, 2000, 3000];
interface RoomMsg {
  you: number; key: string; code: string; public: boolean; host: number; pilot: number; settings: RaceSettings; phase: Phase; round: number; seed: number;
  racers: Racer[]; mine: Racer; grid: number[]; start: number | null; hold: number; auto: number | null; points: [number, number][]; ghosts: number[];
  here: [number, string][]; results: Standing[]; length: number;
}

/** What the link needs of a WebSocket; the checks bring one with a bad connection built in. */
export interface Socket {
  binaryType: string;
  readyState: number;
  send(data: string | ArrayBuffer | ArrayBufferView<ArrayBuffer>): void;
  close(): void;
  onopen: ((e: never) => void) | null;
  onmessage: ((e: { data: unknown }) => void) | null;
  onclose: ((e: never) => void) | null;
}

export interface OnlineOptions {
  /** ws(s)://host/ws?token=... without the room. */
  url: string;
  code: string | null;
  invite: (code: string) => string;
  /** To start with in the lobby. */
  look?: { car?: string; paint?: number };
  socket?: (url: string) => Socket;
  /** ms, always growing. */
  clock?: () => number;
}

/** A race room on the server. */
export class OnlineLink implements RaceLink {
  readonly online = true;
  me = 0;
  host = 0;
  code: string | null = null;
  phase: Phase = 'lobby';
  settings: RaceSettings = { ...DEFAULT_SETTINGS };
  racers: Racer[] = [];
  grid: number[] = [];
  seed = 1;
  ping = 0;
  connected = false;
  points = new Map<number, number>();
  chat: { from: string; text: string }[] = [];
  results: Standing[] = [];
  reason = '';
  /** Bytes and messages so far, for the checks. */
  readonly traffic = { up: 0, down: 0, upN: 0, downN: 0 };

  private o: OnlineOptions;
  private clock: () => number;
  private ws: Socket | null = null;
  private key = '';
  private hears = new Set<(what: LinkEvent) => void>();
  private hitHeard: ((from: number, impulse: Vec3, point: Vec3, to: number) => void) | null = null;
  private pilot = 0;
  left: ReadonlySet<number> = new Set();
  ghosts: ReadonlySet<number> = new Set();
  private round = 0;
  private startAt: number | null = null;
  private hold = 1;
  private auto: number | null = null;
  private slots = new Map<number, number>();
  private closed = false;
  private lostAt = 0;
  private tries = 0;
  private timer: ReturnType<typeof setInterval> | undefined;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private settle: { ok: () => void; no: (e: Error) => void } | null = null;
  private isLoaded = false;

  // The server's clock: ours + offset, which slides towards the best measurement.
  private samples: { rtt: number; off: number; at: number }[] = [];
  private offset = 0;
  private offsetAt = 0;
  private pings = 0;
  private pingAt = 0;

  // Cars of the others.
  private movers = Array.from({ length: MAX_RACERS }, () => new Mover());
  private seen: Seen[] = this.movers.map((m) => ({ id: 0, frame: m.frame, drawnAt: 0 }));
  private eye: number | null = null;
  private ack = 0;
  private walk: { i: number; now: number; race: number; ex: number; ez: number; done: IteratorResult<Seen>; res: { done: false; value: Seen } };
  private iter: IterableIterator<Seen>;
  private tmp = newFrame();

  // Cars of mine: the last state given, and when the next is due.
  private own = Array.from({ length: MAX_RACERS }, () => ({ f: newFrame(), t: -1, heading: 0, yawRate: 0, due: 0, jumped: true, extras: -1, extrasAt: 0, has: false, known: false }));
  private up = new DataView(new ArrayBuffer(9 + MAX_RACERS * 28));
  private upBytes = new Uint8Array(this.up.buffer);
  private upLen = 0;
  private sentAt = 0;
  private flushing = false;

  private reports = Array.from({ length: MAX_RACERS }, () => ({ p: null as Progress | null, t: 0, sig: -1, due: 0, lap: 0, lapTime: undefined as number | undefined, lapAt: -1e9 }));
  private prog = new DataView(new ArrayBuffer(3 + MAX_RACERS * PROGRESS));
  private clashes = new Clashes({
    tell: (mine, other, j, at, t, span) => this.write(putHit(mine, other, j, at, t, span)),
    feel: (mine, other, j, at) => this.hitHeard?.(this.grid[other], j, at, this.grid[mine]),
  });
  private lines: Standing[] = [];
  standings: Standing[] = [];

  constructor(o: OnlineOptions) {
    this.o = o;
    this.clock = o.clock ?? (() => performance.now());
    this.code = o.code;
    const res = { done: false as const, value: this.seen[0] };
    this.walk = { i: 0, now: 0, race: 0, ex: NaN, ez: 0, res, done: { done: true, value: undefined } };
    this.iter = { next: () => this.nextCar(), [Symbol.iterator]() { return this; } } as IterableIterator<Seen>;
  }

  /** Connects; resolves once we are in the room. */
  open(): Promise<this> {
    return new Promise((ok, no) => {
      this.settle = { ok: () => ok(this), no };
      this.connect();
      this.timer = setInterval(() => this.beat(), 50);
    });
  }

  private connect() {
    const url = `${this.o.url}&mode=circuit&v=${PROTOCOL}${this.code ? `&code=${this.code}` : ''}${this.key ? `&key=${this.key}` : ''}`;
    const ws = this.o.socket ? this.o.socket(url) : (new WebSocket(url) as unknown as Socket);
    this.ws = ws;
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => {
      this.samples = [];
      this.pings = 0;
      this.pingAt = 0;
      this.beat();
    };
    ws.onmessage = (e) => {
      if (this.ws !== ws) return;
      this.traffic.downN++;
      if (typeof e.data === 'string') {
        this.traffic.down += e.data.length;
        this.text(JSON.parse(e.data));
      } else {
        this.traffic.down += (e.data as ArrayBuffer).byteLength;
        this.data(new DataView(e.data as ArrayBuffer));
      }
    };
    ws.onclose = () => {
      if (this.ws !== ws || this.closed) return;
      this.ws = null;
      if (this.settle && !this.me) return this.end('Could not reach the race server.');
      if (this.connected) {
        this.connected = false;
        this.lostAt = this.clock();
        this.tries = 0;
        this.tell('racers');
      }
      if (this.clock() - this.lostAt > GIVE_UP) return this.end('Connection lost.');
      this.retry = setTimeout(() => this.connect(), TRIES[Math.min(this.tries++, TRIES.length - 1)]);
    };
  }

  /** It's over: tells whoever is waiting why. */
  private end(why: string) {
    if (this.closed) return;
    this.closed = true;
    this.connected = false;
    this.reason = why;
    clearInterval(this.timer);
    clearTimeout(this.retry);
    const ws = this.ws;
    this.ws = null;
    ws?.close();
    if (this.settle && !this.me) this.settle.no(new Error(why));
    this.settle = null;
    this.tell('closed');
  }

  private write(b: string | ArrayBuffer | ArrayBufferView<ArrayBuffer>): boolean {
    if (this.ws?.readyState !== 1) return false;
    this.ws.send(b);
    this.traffic.upN++;
    this.traffic.up += typeof b === 'string' ? b.length : b.byteLength;
    return true;
  }
  private json(m: unknown) {
    this.write(JSON.stringify(m));
  }

  on(f: (what: LinkEvent) => void) {
    this.hears.add(f);
    return () => void this.hears.delete(f);
  }
  private tell(what: LinkEvent) {
    for (const f of [...this.hears]) f(what);
  }

  // ---- What comes in ----

  private text(m: { t: string } & Record<string, unknown>) {
    if (m.t === 'closed') return this.end(String(m.msg));
    if (m.t === 'chat') {
      this.chat.push({ from: String(m.from), text: String(m.text) });
      if (this.chat.length > 50) this.chat.shift();
      return this.tell('chat');
    }
    if (m.t === 'room') this.roomNews(m as unknown as RoomMsg);
  }

  private roomNews(r: RoomMsg) {
    const first = !this.me, was = { racers: JSON.stringify([this.racers, this.host, this.pilot, this.connected, this.auto, [...this.points], [...this.left]]), settings: JSON.stringify(this.settings), phase: this.phase };
    const newRound = r.round !== this.round;
    this.me = r.you;
    this.key = r.key;
    this.code = r.code;
    this.host = r.host;
    this.pilot = r.pilot;
    this.settings = r.settings;
    this.seed = r.seed;
    this.racers = r.racers;
    this.points = new Map(r.points);
    const here = new Set(r.here.map((p) => p[0]));
    this.left = new Set(r.grid.filter((id) => id < BOT_ID && !here.has(id)));
    this.ghosts = new Set(r.ghosts);
    this.auto = r.auto;
    this.hold = r.hold;
    this.startAt = r.start;
    this.connected = true;
    if (newRound || r.grid.length !== this.grid.length) {
      this.round = r.round;
      for (const v of this.movers) v.reset();
      for (const v of this.own) Object.assign(v, { t: -1, has: false, known: false, jumped: true, due: 0, extras: -1 });
      for (const v of this.reports) Object.assign(v, { p: null, sig: -1, lap: 0, lapTime: undefined, lapAt: -1e9 });
      this.clashes.clear();
      this.eye = null;
      this.upLen = 0;
      this.isLoaded = false;
      this.lines = r.racers.map((x) => ({ id: x.id, lap: 0, s: 0, gap: 0, last: 0, best: 0, tyre: x.tyre, tyreAge: 0, stops: 0, inPit: false, penalty: 0, state: 'racing', time: 0 }));
      this.standings = [...this.lines];
    }
    this.grid = r.grid;
    this.slots = new Map(r.grid.map((id, i) => [id, i]));
    if (r.phase === 'results') this.results = r.results;
    // Our own clock may have seen the lights go out before the server's word of it came.
    this.phase = r.phase === 'grid' && this.phase === 'race' && !newRound ? 'race' : r.phase;
    // Whatever was said just before the connection went may not have arrived.
    if (this.isLoaded && this.phase === 'grid' && this.startAt === null && !first && !newRound && was.phase === 'grid') this.json({ t: 'loaded' });
    if (first) {
      if (this.o.look && !this.watching) this.edit(this.o.look);
      this.settle?.ok();
      this.settle = null;
    }
    if (was.settings !== JSON.stringify(this.settings)) this.tell('settings');
    if (was.racers !== JSON.stringify([this.racers, this.host, this.pilot, true, this.auto, [...this.points], [...this.left]])) this.tell('racers');
    if (this.phase !== was.phase || newRound) {
      if (this.phase === 'results') this.tell('results');
      this.tell('phase');
    }
  }

  private data(d: DataView) {
    const kind = d.getUint8(0);
    if (kind === DOWN.frame) {
      this.ack = d.getUint16(1, true);
      const now = this.serverNow(), ms = now + ((d.getUint32(3, true) - now) | 0);
      let o = 8;
      for (let n = d.getUint8(7); n > 0; n--) {
        const f = this.tmp;
        o = getCar(d, o, f);
        const v = this.movers[got.slot], id = this.grid[got.slot];
        if (!v || id === undefined) continue;
        if (this.drives(id)) {
          // Back after a reload: where our own car was.
          const o = this.own[got.slot];
          if (!o.has) {
            const { lost, tyre } = got.extras ? f : o.f;
            Object.assign(o.f, f, { fx: 0, lost, tyre });
          }
          o.known = true;
          continue;
        }
        if (got.extras) {
          v.frame.lost = f.lost;
          v.frame.tyre = f.tyre;
        }
        if (v.add((ms - got.age) / 1000, now / 1000, f, got.yawRate, got.jumped)) v.frame.fx = f.fx;
      }
    } else if (kind === DOWN.standings) {
      const n = d.getUint8(1);
      this.standings.length = 0;
      for (let i = 0; i < n; i++) {
        const o = 2 + i * STANDING, line = this.lines[d.getUint8(o)];
        if (!line) continue;
        getStanding(d, o, line);
        this.standings.push(line);
      }
    } else if (kind === DOWN.pong) {
      const now = this.clock(), rtt = now - d.getFloat64(1, true);
      this.samples.push({ rtt, off: d.getFloat64(9, true) + rtt / 2 - now, at: now });
      if (this.samples.length > 24) this.samples.shift();
      this.ping = Math.round(this.best().rtt);
      this.slide(now);
    } else if (kind === DOWN.hit) this.struck(d);
  }

  // ---- The clock ----

  /** The quickest answer is the most truthful; an old one slowly loses to newer ones as the clocks drift. */
  private best() {
    const now = this.clock();
    let b = this.samples[0];
    for (const s of this.samples) if (s.rtt + (now - s.at) * 0.0003 < b.rtt + (now - b.at) * 0.0003) b = s;
    return b;
  }

  private slide(now: number) {
    if (!this.samples.length) return;
    const want = this.best().off, d = want - this.offset, dt = Math.min(100, now - this.offsetAt);
    this.offsetAt = now;
    // While cars are moving it may only creep (15 ms at once are 1.2 m for every car at 300 km/h; a hundredth more or less speed isn't seen).
    const free = this.phase === 'lobby' || this.phase === 'results' || this.startAt === null || this.startAt - (now + want) > 1500 || Math.abs(d) > 250;
    this.offset += free ? d : Math.max(-dt * 0.01, Math.min(dt * 0.01, d));
  }

  /** The server's clock, ms. */
  serverNow() {
    return this.clock() + this.offset;
  }

  now() {
    if (this.phase === 'lobby') return -SWEEP - 8;
    if (this.startAt === null) return -SWEEP - 5 - this.hold;
    return (this.serverNow() - this.startAt) / 1000;
  }

  lights() {
    return lightsAt(this.phase, this.now(), this.hold);
  }

  /** Upkeep: from a timer, and from every frame that is drawn. */
  private beat(drawing = false) {
    const t = this.clock();
    if (this.phase === 'grid' && this.startAt !== null && this.now() >= 0) {
      this.phase = 'race';
      this.tell('phase');
    }
    if (this.ws?.readyState !== 1) return;
    if (t >= this.pingAt) {
      // A handful at once to find the clock, then one now and then to keep it.
      this.pingAt = t + (++this.pings < 10 ? 120 : 1500);
      const b = new DataView(new ArrayBuffer(9));
      b.setUint8(0, UP.ping);
      b.setFloat64(1, t, true);
      this.write(b.buffer);
    }
    // (Every time, so that it creeps and doesn't step.)
    this.slide(t);
    // Says what has arrived (the server sends no more than the connection takes) and that this page is drawing.
    if (drawing && this.phase !== 'lobby' && t - this.sentAt > 100 && !this.upLen) {
      this.header();
      this.flush();
    }
    this.clashes.beat(this.serverNow());
  }

  // ---- The room ----

  get watching() {
    return this.phase !== 'lobby' && !this.slots.has(this.me);
  }
  get runsBots() {
    return this.pilot === this.me;
  }
  get startsIn() {
    return this.auto === null || this.phase !== 'lobby' ? null : Math.max(0, Math.ceil((this.auto - this.serverNow()) / 1000));
  }
  get invite() {
    return this.code ? this.o.invite(this.code) : null;
  }

  set(p: Partial<RaceSettings>) {
    this.json({ t: 'set', p });
  }
  edit(p: Partial<Pick<Racer, 'car' | 'paint' | 'number' | 'tyre'>>, id = this.me) {
    // Shown at once; the server's answer puts it right if it doesn't agree.
    const r = this.phase === 'lobby' && id === this.me ? this.racers.find((x) => x.id === id) : undefined;
    if (r && p.paint !== undefined) r.paint = p.paint;
    this.json({ t: 'edit', p, ...(id === this.me ? {} : { id }) });
  }
  ready(on: boolean) {
    this.json({ t: 'ready', on });
  }
  start() {
    this.json({ t: 'start' });
  }
  loaded() {
    if (this.isLoaded || this.phase !== 'grid') return;
    this.isLoaded = true;
    this.json({ t: 'loaded' });
  }
  again(straight = false) {
    this.json({ t: 'again', straight });
  }
  kick(id: number) {
    this.json({ t: 'kick', id });
  }
  say(text: string) {
    this.json({ t: 'chat', text });
  }
  pause() {}
  leave() {
    if (this.closed) return;
    this.json({ t: 'bye' });
    this.end('');
    this.hears.clear();
  }

  // ---- Cars ----

  private drives(id: number) {
    return id === this.me || (id >= BOT_ID && this.pilot === this.me);
  }

  send(state: CarFrame, id = this.me) {
    const slot = this.slots.get(id);
    if (slot === undefined || !this.drives(id) || this.phase === 'lobby') return;
    this.beat(true);
    const o = this.own[slot], t = this.clock(), dt = (t - o.t) / 1000, p = o.f;
    if (o.t >= 0 && dt <= 0) return;
    const heading = Math.atan2(2 * (state.qw * state.qy + state.qx * state.qz), 1 - 2 * (state.qy * state.qy + state.qx * state.qx));
    if (o.has && dt < 0.5) {
      let turned = heading - o.heading;
      if (turned > Math.PI) turned -= 2 * Math.PI;
      else if (turned < -Math.PI) turned += 2 * Math.PI;
      o.yawRate += (turned / dt - o.yawRate) * Math.min(1, dt * 40);
      if (Math.hypot(state.x - p.x - p.vx * dt, state.z - p.z - p.vz * dt) > 8) o.jumped = true;
    } else o.yawRate = 0;
    // A bot taken over goes on from where everyone last saw it: a small difference, not a jump.
    if (!o.has) o.jumped = !o.known && !(this.movers[slot].at > -Infinity);
    o.heading = heading;
    o.t = t;
    o.has = true;
    Object.assign(p, state);
    // (A little early is better than a whole frame late.)
    if (t < o.due - 5 && !o.jumped) return;
    let gap = Infinity;
    for (let i = 0; i < this.grid.length; i++) {
      const v = this.movers[i];
      if (v.at > -Infinity && !this.drives(this.grid[i])) gap = Math.min(gap, Math.hypot(v.frame.x - p.x, v.frame.z - p.z));
    }
    const step = 1000 / (gap < ALONE ? NEAR_HZ : Math.hypot(p.vx, p.vz) > 0.5 ? FAR_HZ : PARKED_HZ);
    o.due = o.due + step > t ? o.due + step : t + step;
    if (o.due > t + step) o.due = t + step;
    const extras = ((p.lost & 0xfff) << 8) | ((p.tyre & 7) << 20), full = extras !== o.extras || t - o.extrasAt > 1000;
    if (!this.upLen) this.header();
    this.upLen = putCar(this.up, this.upLen, slot, p, o.yawRate, full, o.jumped);
    this.upBytes[8]++;
    o.jumped = false;
    if (full) {
      o.extras = extras;
      o.extrasAt = t;
    }
    // All cars of this frame go in one message.
    if (!this.flushing) {
      this.flushing = true;
      queueMicrotask(this.flush);
    }
  }

  private header() {
    this.up.setUint8(0, UP.state);
    this.up.setUint8(1, this.round);
    this.up.setUint16(2, this.ack, true);
    this.up.setUint32(4, Math.round(this.serverNow()) >>> 0, true);
    this.up.setUint8(8, 0);
    this.upLen = 9;
  }

  private flush = () => {
    this.flushing = false;
    if (!this.upLen) return;
    this.write(new Uint8Array(this.up.buffer, 0, this.upLen) as Uint8Array<ArrayBuffer>);
    this.upLen = 0;
    this.sentAt = this.clock();
  };

  frames() {
    this.beat(true);
    const w = this.walk, eye = this.eye ?? this.slots.get(this.me);
    w.i = 0;
    w.now = this.serverNow() / 1000;
    w.race = w.now - (this.startAt ?? 0) / 1000;
    w.ex = NaN;
    if (eye !== undefined) {
      const f = this.own[eye].has ? this.own[eye].f : this.movers[eye].at > -Infinity ? this.movers[eye].frame : null;
      if (f) {
        w.ex = f.x;
        w.ez = f.z;
      }
    }
    return this.iter;
  }

  private nextCar(): IteratorResult<Seen> {
    const w = this.walk;
    while (this.phase !== 'lobby' && w.i < this.grid.length) {
      const i = w.i++, id = this.grid[i], v = this.movers[i];
      if (this.drives(id)) continue;
      // No car of our own to bump into them with: they can all be drawn from known states.
      const dist = this.eye !== null || w.ex !== w.ex ? Infinity : Math.hypot(v.frame.x - w.ex, v.frame.z - w.ez);
      if (!v.draw(w.now, dist)) continue;
      const s = this.seen[i];
      s.id = id;
      s.drawnAt = w.race - (w.now - v.at);
      w.res.value = s;
      return w.res;
    }
    return w.done;
  }

  last(id: number) {
    const i = this.slots.get(id);
    if (i === undefined) return null;
    if ((this.own[i].has || this.own[i].known) && this.drives(id)) return this.own[i].f;
    return this.movers[i].at > -Infinity ? this.movers[i].frame : null;
  }

  watch(id: number | null) {
    const slot = id === null || id === this.me ? null : this.slots.get(id) ?? null;
    if (slot === this.eye) return;
    this.eye = slot;
    this.write(new Uint8Array([UP.watch, slot ?? 255]));
  }

  // ---- The race ----

  progress(p: Progress, id = this.me) {
    const slot = this.slots.get(id);
    if (slot === undefined || !this.drives(id) || this.phase !== 'race') return;
    const r = this.reports[slot], t = this.clock();
    if (p.lap > r.lap) {
      r.lapTime = p.lapTime;
      r.lapAt = t;
    }
    r.lap = p.lap;
    // Something new goes at once, the metres five times a second.
    const sig = p.lap | (p.pit ? 256 : 0) | ((p.stops ?? 0) << 9) | (p.state === 'out' ? 1 << 17 : 0) | (p.tyre.charCodeAt(0) << 18), change = sig !== r.sig || p.penalty !== r.p?.penalty;
    if (!change && t < r.due) return;
    r.sig = sig;
    r.due = t + 200;
    r.p = r.p ?? { ...p };
    Object.assign(r.p, p);
    // The lap time rides along for a while: the server may count the lap one report later than we do.
    r.p.lapTime = t - r.lapAt < 1500 ? r.lapTime : undefined;
    r.p.stops = p.stops;
    this.prog.setUint8(0, UP.progress);
    this.prog.setUint8(1, this.round);
    this.prog.setUint8(2, 1);
    putProgress(this.prog, 3, slot, r.p, this.now());
    this.write(new Uint8Array(this.prog.buffer, 0, 3 + PROGRESS));
  }

  hit(id: number, impulse: Vec3, point: Vec3, from = this.me) {
    const a = this.slots.get(from), b = this.slots.get(id);
    if (a === undefined || b === undefined || !this.drives(from) || this.drives(id) || this.phase !== 'race') return;
    // (Our frame of a moment ago still has the speed from before the crash.)
    const u = this.own[a].f, v = this.movers[b].frame, weight = (x: number) => WEIGHT[this.racers.find((r) => r.id === x)?.car ?? ''] ?? 1200;
    this.clashes.contact(a, b, impulse, point, this.serverNow(), [weight(from), weight(id)], Math.hypot(u.vx - v.vx, u.vy - v.vy, u.vz - v.vz));
  }

  onHit(f: (from: number, impulse: Vec3, point: Vec3, to: number) => void) {
    this.hitHeard = f;
  }

  private struck(d: DataView) {
    const v = (o: number): Vec3 => [d.getFloat32(o, true), d.getFloat32(o + 4, true), d.getFloat32(o + 8, true)], now = this.serverNow();
    this.clashes.news(d.getUint8(2), d.getUint8(1), v(3), v(15), now + ((d.getUint32(27, true) - now) | 0), d.getUint16(31, true), now);
  }

  /** For the checks: how far off a car's drawn place was at most since last asked, and how it is drawn. */
  probe(id: number) {
    const v = this.movers[this.slots.get(id) ?? 0], off = v.off;
    v.off = 0;
    return { off, lag: v.lag, age: v.age };
  }
  /** For the checks: the connection breaks. */
  cut() {
    this.ws?.close();
  }
}

