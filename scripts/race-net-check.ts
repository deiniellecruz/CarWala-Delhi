/**
 * Two circuit races over a bad network, with the real server and the real client code (src/race/link).
 *
 * Run: node scripts/race-net-check.ts        (needs the server built: cargo build --release in crates/carwala-server)
 *
 * Room A: ten drivers side by side at up to 300 km/h, each with a clock of its own, 60 to 120 ms of ping, up to 20 ms
 * of jitter and 2% of messages lost (a WebSocket sends those again, and everything behind them waits). One loses the
 * connection and comes back. Room B: four drivers and three bots; the host leaves, two cars crash.
 * What everyone sees is compared with where the cars really were at that moment.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BOT_ID, BOTS, ENTRY, WEIGHT } from '../src/race/link/entry.ts';
import { ceiling, Clashes } from '../src/race/link/clash.ts';
import { OnlineLink, type Socket } from '../src/race/link/online.ts';
import { newFrame, type CarFrame, type Vec3 } from '../src/race/link/types.ts';
import { getCar, got, ORIGIN, PROTOCOL, putCar } from '../src/race/link/wire.ts';

const DIR = 'crates/carwala-server', LAP = 1500, PORT = Number(process.env.CHECK_PORT ?? 8793), HTTP = `http://127.0.0.1:${PORT}`;
let bad = 0;
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) bad++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let seed = 11;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const at = (a: number[], q: number) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * q))] ?? 0;
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);

// ---- Both sides must hold the same lists and read the same bytes ----

{
  const rs = readFileSync(`${DIR}/src/entry.rs`, 'utf8');
  const cars = [...new Set([...rs.matchAll(/\("(\w+)", Class::(\w+), (\d+)\)/g)].map((m) => `${m[1]} ${m[2].toLowerCase()} ${m[3]}`))].sort().join();
  check(cars === Object.entries(ENTRY).map(([id, [c, p]]) => `${id} ${c} ${p}`).sort().join(), `the server and the game know the same ${Object.keys(ENTRY).length} vehicles`);
  const cat = [...readFileSync('src/cars/catalog.ts', 'utf8').matchAll(/^ {4}id: '(\w+)'/gm)].map((m) => m[1]);
  check(cat.length > 0 && cat.every((id) => ENTRY[id]) && Object.keys(ENTRY).length === cat.length, 'and those are the ones in the catalogue');
  const kg = [...readFileSync('src/cars/catalog.ts', 'utf8').matchAll(/^ {4}id: '(\w+)'|params: \{ mass: (\d+)/gm)].map((m) => m[1] ?? m[2]).join();
  check(kg === Object.entries(WEIGHT).flat().join(), 'and they weigh the same');
  const bots = [...rs.matchAll(/\("(\w+)", 0x(\w+), (\d+)\)/g)].map((m) => `${m[1]} ${parseInt(m[2], 16)} ${m[3]}`).join();
  check(bots === BOTS.map((b) => b.join(' ')).join(), 'the same bots');
  // A round trip of random cars (the server's extra byte put in by hand).
  const up = new DataView(new ArrayBuffer(40)), down = new DataView(new ArrayBuffer(40)), g = newFrame();
  let place = 0, turn = 0, speed = 0, whole = true;
  for (let i = 0; i < 20000; i++) {
    const q = [rnd() - 0.5, rnd() - 0.5, rnd() - 0.5, rnd() - 0.5], n = Math.hypot(...q);
    const f: CarFrame = { x: (rnd() - 0.5) * 6000, y: rnd() * 40 - 5, z: 11000 + (rnd() - 0.5) * 6000, qx: q[0] / n, qy: q[1] / n, qz: q[2] / n, qw: q[3] / n, vx: (rnd() - 0.5) * 200, vy: rnd() * 20 - 10, vz: (rnd() - 0.5) * 200, steer: rnd() * 2 - 1, throttle: rnd(), brake: rnd(), rpm: rnd() * 15000, lost: Math.floor(rnd() * 512), fx: Math.floor(rnd() * 64), tyre: Math.floor(rnd() * 5) };
    const end = putCar(up, 0, i % 10, f, 1.5, true, false);
    down.setUint8(0, up.getUint8(0));
    down.setUint8(1, 40);
    for (let k = 1; k < end; k++) down.setUint8(k + 1, up.getUint8(k));
    whole &&= getCar(down, 0, g) === end + 1 && got.slot === i % 10 && got.age === 80 && got.yawRate === 1.5 && g.lost === f.lost && g.tyre === f.tyre && g.fx === f.fx;
    place = Math.max(place, Math.hypot(g.x - f.x, g.y - f.y, g.z - f.z));
    speed = Math.max(speed, Math.hypot(g.vx - f.vx, g.vy - f.vy, g.vz - f.vz));
    turn = Math.max(turn, 2 * Math.acos(Math.min(1, Math.abs(g.qx * f.qx + g.qy * f.qy + g.qz * f.qz + g.qw * f.qw))) * 57.3);
  }
  check(whole && place < 0.004 && speed < 0.005 && turn < 0.08, `a car in 25 bytes: off by at most ${(place * 1000).toFixed(1)} mm, ${turn.toFixed(3)}°, ${(speed * 1000).toFixed(1)} mm/s`);
}

// ---- One crash, the same on both sides, whatever arrives when ----

/** Plays a crash between two games: what each of them finds and when (ms), how late the news is, whether a page stands still, the two weights and the speed they met at. */
function crash(finds: [number, Vec3][][], delay: () => number, stall: [number, number][], kg: [number, number], closing: number) {
  const felt: number[][] = [[0, 0, 0], [0, 0, 0]], pipes: { at: number; f: (now: number) => void }[][] = [[], []];
  let hardest = 0;
  const sides = [0, 1].map((me) => new Clashes({
    tell: (_m, _o, j, p, t, span) => {
      const q = pipes[1 - me], push: Vec3 = [j[0], j[1], j[2]];
      hardest = Math.max(hardest, Math.hypot(...push));
      // (In order, as a WebSocket brings them.)
      q.push({ at: Math.max(clock + delay(), q.at(-1)?.at ?? 0), f: (now) => sides[1 - me].news(1 - me, me, push, p, t, span, now) });
      return true;
    },
    feel: (_m, _o, j) => j.forEach((v, i) => (felt[me][i] += v)),
  }));
  let clock = 0;
  for (; clock < 9000; clock += 10) {
    for (const me of [0, 1]) {
      if (clock >= stall[me][0] && clock < stall[me][1]) continue;
      while (pipes[me].length && pipes[me][0].at <= clock) pipes[me].shift()!.f(clock);
      while (finds[me].length && finds[me][0][0] <= clock) {
        const j = finds[me].shift()![1];
        j.forEach((v, i) => (felt[me][i] -= v));
        sides[me].contact(me, 1 - me, j, [0, 0, 0], clock, me ? [kg[1], kg[0]] : kg, closing);
      }
      sides[me].beat(clock);
    }
  }
  return { felt, hardest };
}
{
  // The news before the contact, and the other way round.
  const size = (v: number[]) => Math.hypot(...v), both: string[] = [], none: [number, number][] = [[0, 0], [0, 0]];
  let same = true;
  for (const late of [0, 40, 95, 160, 300]) {
    const f = crash([[[100, [6000, 0, 0]], [130, [2000, 0, 0]]], [[100 + late, [-5000, 0, 0]]]], () => 60, none, [1420, 1420], 10).felt;
    both.push(`${size(f[0]).toFixed(0)}/${size(f[1]).toFixed(0)}`);
    same &&= Math.abs(size(f[0]) - 8000) < 1 && Math.abs(size(f[1]) - 8000) < 1;
  }
  check(same, `a crash of 8000 on one screen and 5000 on the other, that one 0 to 300 ms later: ${both.join(', ')} N·s`);
  // Harder than it can have been: twelve contacts in 150 ms, and half as much on the other screen.
  for (const [a, b] of [['f1', 'f1'], ['f1', 'arjun'], ['arjun', 'f1'], ['f1', 'armado'], ['bullet', 'arjun']]) {
    const kg: [number, number] = [WEIGHT[a], WEIGHT[b]], light = Math.min(...kg), most = ceiling(...kg, 45, 150), told: string[] = [];
    let ok = true, chunk = 0;
    for (const late of [0, 40, 95, 160, 300]) for (const total of [40000, 55000, 70000]) {
      const list = (k: number, at: number): [number, Vec3][] => Array.from({ length: 12 }, (_, i) => [at + (i * 150) / 11, [(k * total) / 12, 0, ((i % 2 ? 1 : -1) * total) / 60]]);
      const { felt: f, hardest } = crash([list(1, 100), list(-0.5, 100 + late)], () => 60, none, kg, 45), s = f.map(size);
      if (total === 70000) told.push(`${s[0].toFixed(0)}/${s[1].toFixed(0)}`);
      chunk = Math.max(chunk, hardest);
      ok &&= size(f[0].map((v, i) => v + f[1][i])) < 0.04 * s[0] && Math.max(...s) < most * 1.03 && Math.min(...s) > Math.min(total, most) * 0.94;
    }
    // (The server's limit: 45 m/s for the heaviest of its class.)
    ok &&= chunk < 45 * light && most < 45 * light;
    check(ok, `${a} into ${b} at 45 m/s, 40 to 70 kN·s by one side: the hardest felt as ${told.join(', ')} N·s, ${(most / light).toFixed(0)} m/s for the lighter one at most`);
  }
  let worst = 0, off = 0, hardest = 0, over = 0;
  const N = 1200, weights = Object.values(WEIGHT);
  for (let n = 0; n < N; n++) {
    // Every third one hard, from a motorcycle to a tank.
    const kg: [number, number] = [0, 0].map(() => weights[Math.floor(rnd() * weights.length)]) as [number, number], closing = n % 3 ? rnd() * 15 : 15 + rnd() * 60, blow = n % 3 ? 7000 : 30000;
    const way = rnd() * 6.28, rub = n % 4 === 0, finds = [0, 1].map((me) => {
      const list: [number, Vec3][] = [], start = 100 + rnd() * 120, k = rub ? 60 : 1 + Math.floor(rnd() * 6);
      for (let i = 0, t = start; i < k; i++, t += rub ? 16 + rnd() * 60 : rnd() * 120) {
        const s = (me ? -1 : 1) * (rub ? 300 : blow) * rnd(), a = way + rnd() * 0.6;
        list.push([t, [Math.cos(a) * s, 0, Math.sin(a) * s]]);
      }
      return list;
    });
    // What each side reckons, cut to what it can have been.
    const sum = finds.map((l) => {
      const all = size(l.reduce((a, [, j]) => a.map((v, i) => v + j[i]), [0, 0, 0])), most = ceiling(...kg, closing, l.at(-1)![0] - l[0][0]);
      if (all > most) over++;
      return Math.min(all, most);
    });
    const still = (): [number, number] => (rnd() < 0.3 ? [100 + rnd() * 400, 200 + rnd() * 1500] : [0, 0]);
    const stall = [still(), still()], hard = Math.max(...sum), scale = Math.max(hard, 100);
    const { felt: f } = crash(finds, () => 30 + rnd() * 60 + (rnd() < 0.05 ? 250 : 0), stall, kg, closing), d = size(f[0].map((v, i) => v + f[1][i])) / scale;
    worst = Math.max(worst, d);
    if (d > 0.07) off++;
    // (A page that stood still finds its contacts so much later that they can be a second crash.)
    if (!stall[0][1] && !stall[1][1]) hardest = Math.max(hardest, Math.abs(size(f[0]) - hard) / scale);
  }
  check(off <= N * 0.002, `${N} random crashes, light and heavy, ${over} reckonings over the limit, late news, stalled pages: equal and opposite on both sides (${off} off by over 7%, worst ${(worst * 100).toFixed(1)}%)`);
  check(hardest < 0.07, `and as hard as the harder of the two, as far as that is possible (within ${(hardest * 100).toFixed(1)}%)`);
}

// ---- The cars as they really are ----

/** One lap's worth of corners and straights (length, radius: + left), driven as hard as a racing car can; then on and on. */
const ROAD: [number, number][] = [[330, 0], [60, -45], [90, 0], [110, 70], [260, 0], [50, 25], [140, 0], [160, -160], [300, 0]];
const TABLE = (() => {
  const bend = (s: number) => {
    s %= LAP;
    for (const [l, r] of ROAD) { if (s < l) return r ? 1 / r : 0; s -= l; }
    return 0;
  };
  const n = LAP * 4, v = new Float64Array(n);
  for (let i = 0; i < n; i++) v[i] = Math.min(85, Math.sqrt(32 / Math.max(1e-6, Math.abs(bend(i)))));
  for (let i = n - 2; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[i + 1] ** 2 + 2 * 38));
  const rows: number[][] = [];
  let s = 0, u = 0, x = 0, z = 0, h = 0, k = 0;
  // Every 5 ms: x, z, heading, speed, turning, metres.
  for (let t = 0; s < n - 2; t += 0.005) {
    rows.push([x, z, h, u, k * u, s]);
    u = Math.min(u + Math.min(14, 700 / Math.max(10, u)) * 0.005, v[Math.floor(s)]);
    // Steering takes a moment too.
    k += (bend(s) - k) * 0.03;
    h += k * u * 0.005;
    x += Math.sin(h) * u * 0.005;
    z += Math.cos(h) * u * 0.005;
    s += u * 0.005;
  }
  return rows;
})();
const row = [0, 0, 0, 0, 0, 0];
const table = (t: number) => {
  const k = Math.max(0, Math.min(TABLE.length - 2, t / 0.005)), i = Math.floor(k), f = k - i;
  for (let j = 0; j < 6; j++) row[j] = TABLE[i][j] + (TABLE[i + 1][j] - TABLE[i][j]) * f;
  return row;
};
/** Car `place` of the grid at race time `t`: a little behind the one before it, side by side with it in turns; `wide`: metres to the left. */
function truth(place: number, t: number, f: CarFrame) {
  const lag = place * 0.12, [x, z, h, v, w] = table(Math.max(0, t) - lag * Math.min(1, Math.max(0, t) / 5)), side = (place % 2 ? 1.6 : -1.6) + 0.5 * Math.sin(t * 0.7 + place), sv = 0.35 * Math.cos(t * 0.7 + place);
  const back = Math.max(0, 1 - Math.max(0, t) / 5) * place * 6, c = Math.cos(h), s = Math.sin(h), pull = t > 0 && t < 5 ? (place * 6) / 5 : 0;
  const along = (v + pull) - w * side;
  f.x = x + c * side - s * back + ORIGIN.x;
  f.z = z - s * side - c * back + ORIGIN.z;
  f.y = 0.5;
  f.vx = t > 0 ? s * along + c * sv : 0;
  f.vz = t > 0 ? c * along - s * sv : 0;
  f.qy = Math.sin(h / 2);
  f.qw = Math.cos(h / 2);
  f.steer = Math.max(-1, Math.min(1, w * 0.5));
  f.throttle = 1;
  return row[5] - back - 8;
}

// ---- A bad connection ----

interface Net { up: number; down: number; jitter: number; loss: number; lost: number }
/** A WebSocket whose messages take their time. What is lost is sent again after a round trip and a bit, and holds up the rest. */
class Slow implements Socket {
  binaryType = 'arraybuffer';
  onopen: Socket['onopen'] = null;
  onmessage: Socket['onmessage'] = null;
  onclose: Socket['onclose'] = null;
  private ws: WebSocket;
  private outAt = 0;
  private inAt = 0;
  private n: Net;
  constructor(url: string, n: Net) {
    this.n = n;
    this.ws = new WebSocket(url);
    this.ws.binaryType = 'arraybuffer';
    this.ws.onopen = () => this.onopen?.(0 as never);
    // (Not before what was said last has arrived.)
    this.ws.onclose = () => setTimeout(() => this.onclose?.(0 as never), Math.max(0, this.inAt - performance.now()) + 1);
    this.ws.onmessage = (e) => {
      const t = (this.inAt = Math.max(this.inAt, performance.now() + this.delay(this.n.down)));
      setTimeout(() => this.onmessage?.({ data: e.data }), t - performance.now());
    };
  }
  private delay(base: number) {
    const lost = rnd() < this.n.loss;
    if (lost) this.n.lost++;
    return base + rnd() * this.n.jitter + (lost ? this.n.up + this.n.down + 60 : 0);
  }
  get readyState() { return this.ws.readyState; }
  send(d: string | ArrayBuffer | ArrayBufferView<ArrayBuffer>) {
    const copy = typeof d === 'string' ? d : ArrayBuffer.isView(d) ? d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) : d.slice(0);
    const t = (this.outAt = Math.max(this.outAt, performance.now() + this.delay(this.n.up)));
    setTimeout(() => this.ws.readyState === 1 && this.ws.send(copy), t - performance.now());
  }
  // (What was sent before still goes out.)
  close() { setTimeout(() => this.ws.close(), Math.max(0, this.outAt - performance.now()) + 1); }
}

// ---- The server ----

const data = mkdtempSync(join(tmpdir(), 'race-net-'));
const bin = ['release', 'debug'].map((d) => `${DIR}/target/${d}/carwala-server`).filter(existsSync).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
if (!bin) {
  console.error('FAIL the server is not built: cargo build --release --manifest-path crates/carwala-server/Cargo.toml');
  process.exit(1);
}
const server = spawn(bin, [], { env: { ...process.env, PORT: String(PORT), CARWALA_DATA: join(data, 'db.json'), CARWALA_TRACK_LENGTH: String(LAP) }, stdio: ['ignore', 'ignore', 'inherit'] });
const stop = () => {
  server.kill('SIGKILL');
  rmSync(data, { recursive: true, force: true });
};
process.on('exit', stop);
for (let i = 0; i < 100 && !(await fetch(`${HTTP}/api/health`).then((r) => r.ok, () => false)); i++) await sleep(50);
const post = async (path: string, body: unknown, token = '') => (await fetch(`${HTTP}/api${path}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) })).json() as Promise<Record<string, string>>;
const cpu = () => { const f = readFileSync(`/proc/${server.pid}/stat`, 'utf8').split(' '); return (Number(f[13]) + Number(f[14])) * 10; };

interface Driver {
  link: OnlineLink; net: Net; name: string; quiet: boolean; startAt: number; mine: CarFrame; bots: Map<number, CarFrame>; lapAt: Map<number, number>;
  /** Per car seen: last drawn and last true place. */
  was: Map<number, { x: number; z: number; tx: number; tz: number; t: number; gap: number }>;
  err: number[]; ahead: number[]; aside: number[]; step: number[]; far: number[]; farStep: number[]; away: number; took: Map<number, [number, number]>;
}
async function driver(name: string, code: string | null, socket = true): Promise<Driver> {
  const token = (await post('/register', { name })).token, oneWay = 30 + rnd() * 30, net: Net = { up: oneWay * (0.85 + rnd() * 0.3), down: oneWay * (0.85 + rnd() * 0.3), jitter: 20, loss: 0.02, lost: 0 };
  const skew = rnd() * 1e6;
  const link = new OnlineLink({ url: `ws://127.0.0.1:${PORT}/ws?token=${token}`, code, invite: (c) => c, socket: socket ? (u) => new Slow(u, net) : undefined, clock: () => performance.now() + skew });
  await link.open();
  return { link, net, name, quiet: false, startAt: NaN, mine: newFrame(), bots: new Map(), lapAt: new Map(), was: new Map(), err: [], ahead: [], aside: [], step: [], far: [], farStep: [], away: 0, took: new Map() };
}
const newRoom = async (settings: object) => {
  const { token } = await post('/register', { name: 'Maker' });
  return (await post('/rooms/new', { mode: 'circuit', settings }, token)).code;
};

const real = newFrame();
/** One frame of one player's game. */
function frame(d: Driver) {
  const l = d.link;
  if (d.quiet || l.phase === 'lobby' || l.phase === 'results') return;
  if (l.phase === 'grid') l.loaded();
  const t = l.now(), order = l.grid;
  if (l.phase === 'race' && Number.isNaN(d.startAt)) d.startAt = performance.now() - t * 1000;
  const drive = (id: number, f: CarFrame) => {
    const place = order.indexOf(id);
    if (place < 0) return;
    const m = truth(place, t, f);
    // A bot taken over starts from where it was seen and finds its line from there.
    const off = d.took.get(id);
    if (off) {
      f.x += off[0]; f.z += off[1];
      off[0] *= 0.97; off[1] *= 0.97;
    }
    l.send(f, id);
    if (t < 0) return;
    const lap = Math.max(0, Math.floor(m / LAP)), from = d.lapAt.get(id) ?? 0, key = id * 100 + lap;
    if (lap > 0 && !d.lapAt.has(key)) { d.lapAt.set(key, t); }
    const lapTime = lap > 0 ? d.lapAt.get(key)! - (d.lapAt.get(key - 1) ?? 0) : undefined;
    void from;
    l.progress({ lap, s: ((m % LAP) + LAP) % LAP, lapTime, tyre: 'soft', pit: false, penalty: 0, state: 'racing' }, id);
  };
  if (order.includes(l.me)) drive(l.me, d.mine);
  if (l.runsBots)
    for (const id of order) {
      if (id < BOT_ID) continue;
      let f = d.bots.get(id);
      if (!f) {
        d.bots.set(id, (f = newFrame()));
        const seen = l.last(id);
        if (seen && t > 0) {
          truth(order.indexOf(id), t, real);
          d.took.set(id, [seen.x - real.x, seen.z - real.z]);
        }
      }
      drive(id, f);
    }
  for (const c of l.frames()) {
    // (Someone who has left the race rolls to a stop.)
    if (l.left.has(c.id)) continue;
    // (The cars' own clocks differ from ours by a few ms at most: checked by the start.)
    truth(order.indexOf(c.id), t, real);
    const f = c.frame, gap = Math.hypot(real.x - d.mine.x, real.z - d.mine.z), ex = f.x - real.x, ez = f.z - real.z, v = Math.hypot(real.vx, real.vz) || 1, w = d.was.get(c.id);
    if (w && t > 1 && t - w.t < 0.05 && t > d.away) {
      // What the eye sees: how far this frame's step was from the step it should have been.
      const step = Math.hypot(f.x - w.x - (real.x - w.tx), f.z - w.z - (real.z - w.tz)) / ((t - w.t) * 60);
      if (process.env.DEBUG && step > 0.4) console.log(`step ${step.toFixed(2)} ${d.name} sees ${c.id} at ${t.toFixed(2)} gap ${gap.toFixed(0)} err ${Math.hypot(ex, ez).toFixed(1)} dt ${((t - w.t) * 1000).toFixed(0)}`, d.link.probe(c.id));
      if (gap < 60) {
        d.err.push(Math.hypot(ex, ez));
        d.ahead.push(Math.abs((ex * real.vx + ez * real.vz) / v));
        d.aside.push(Math.abs((ex * real.vz - ez * real.vx) / v));
        d.step.push(step);
      } else {
        d.farStep.push(step);
      }
    }
    d.was.set(c.id, { x: f.x, z: f.z, tx: real.x, tz: real.z, t, gap });
  }
}

// ---- Off they go ----

const codeA = await newRoom({ laps: 1, fill: 0 }), codeB = await newRoom({ laps: 1, fill: 7 });
const A = await Promise.all(Array.from({ length: 10 }, (_, i) => driver(`Driver ${i}`, codeA)));
const B: Driver[] = [];
for (let i = 0; i < 4; i++) B.push(await driver(`Rival ${i}`, codeB));
await sleep(1300);
check(A.every((d) => d.link.racers.length === 10) && new Set(A[0].link.racers.map((r) => r.number)).size === 10, 'ten drivers in one lobby, ten different numbers');
check(B[0].link.racers.filter((r) => r.bot).length === 3 && B[1].link.host === B[0].link.me, 'four drivers, three bots, the first in is the host');
const full = await driver('Eleven', codeA).then(() => '', (e: Error) => e.message);
check(/full/.test(full), `an eleventh is told: ${full}`);
const none = await driver('Lost', 'ZZZZZ').then(() => '', (e: Error) => e.message);
check(/No room/.test(none), `a wrong code: ${none}`);
for (const d of A) d.link.ready(true);
B[0].link.start();
// Crashes: each side reckons its own.
const felt = new Map<number, number[]>();
for (const d of B) d.link.onHit((_from, j, _p, to) => felt.set(to, (felt.get(to) ?? [0, 0, 0]).map((v, i) => v + j[i])));

const everyone = [...A, ...B];
let last = performance.now(), busy = 0;
const loop = setInterval(() => {
  const t = performance.now();
  for (const d of everyone) frame(d);
  busy = Math.max(busy, performance.now() - t);
  last = t;
}, 1000 / 60);
void last;
const until = async (f: () => boolean, ms: number) => { for (const t = performance.now(); !f() && performance.now() - t < ms; ) await sleep(20); return f(); };

check(await until(() => everyone.every((d) => d.link.phase !== 'lobby' && d.link.now() > -5), 24_000), 'everyone on the grid, the lights come on');
// A stranger who sends rubbish, all race long.
const rude = new WebSocket(`ws://127.0.0.1:${PORT}/ws?token=${(await post('/register', { name: 'Rude' })).token}&mode=circuit&v=${PROTOCOL}&code=${codeB}`);
rude.binaryType = 'arraybuffer';
await new Promise((r) => (rude.onopen = r));
const noise = setInterval(() => {
  for (let i = 0; i < 3; i++) rude.send(Uint8Array.from({ length: Math.floor(rnd() * 90) }, (_, k) => (k ? Math.floor(rnd() * 256) : 1 + Math.floor(rnd() * 6))));
  rude.send(rnd() < 0.5 ? '{"t":"start"}' : '{"t":"set","p":{"laps":1e999}}');
}, 40);
check(await until(() => everyone.every((d) => d.link.phase === 'race' && !Number.isNaN(d.startAt)), 16_000), 'lights out');
for (const [name, room] of [['A', A], ['B', B]] as const) {
  const s = room.map((d) => d.startAt), spread = Math.max(...s) - Math.min(...s);
  check(spread < 30, `room ${name}: the lights go out within ${spread.toFixed(1)} ms on ${s.length} screens`);
}
check(new Set(A.map((d) => d.link.grid.join())).size === 1 && new Set(A.map((d) => d.link.seed)).size === 1, 'the same grid and seed for all');

const t0 = performance.now(), cpu0 = cpu(), bytes0 = A.map((d) => ({ ...d.link.traffic }));
await sleep(6000);
{
  const s = (performance.now() - t0) / 1000, one = (k: 'up' | 'down' | 'upN' | 'downN') => mean(A.map((d, i) => d.link.traffic[k] - bytes0[i][k])) / s;
  // What the same room would send the old way: everyone's state as text, 30 times a second to each.
  const old = JSON.stringify({ t: 'states', ts: Date.now(), s: A.map((d) => [d.link.me, 1234.56, 12.34, 11234.56, 0.1234, 0.1234, 0.1234, 0.1234, 81.25, 123456789]) }).length * 30;
  // Every message costs 2 to 4 bytes of WebSocket, 22 of TLS and 40 of TCP/IP on top.
  const wire = (b: number, n: number) => ((b + n * 66) / 1024).toFixed(1);
  console.log(`     ten cars close together: down ${(one('down') / 1024).toFixed(1)} KB/s in ${one('downN').toFixed(0)} messages, up ${(one('up') / 1024).toFixed(1)} KB/s in ${one('upN').toFixed(0)} (on the wire with headers: ${wire(one('down'), one('downN'))} and ${wire(one('up'), one('upN'))}); as text it was ${(old / 1024).toFixed(1)} KB/s down`);
  console.log(`     the room of ten: ${((one('down') * 10) / 1024).toFixed(0)} KB/s out, ${((one('up') * 10) / 1024).toFixed(0)} KB/s in, before ${((old * 10) / 1024).toFixed(0)} out; server CPU ${((cpu() - cpu0) / s / 10).toFixed(1)}% of a core for both rooms`);
  check(one('down') < old / 2.5 && one('down') < 11 * 1024, 'under half of what text takes');
}

// The crash: both cars reckon it, one harder than the other, one a tenth of a second later.
{
  // The two that are closest, once they are close enough to touch at all.
  const apart = (p: Driver, q: Driver) => Math.hypot(p.mine.x - q.mine.x, p.mine.z - q.mine.z), pairs = [[B[1], B[2]], [B[1], B[3]], [B[2], B[3]]];
  const [b, c] = pairs.sort((p, q) => apart(p[0], p[1]) - apart(q[0], q[1]))[0];
  await until(() => apart(b, c) < 20, 8000);
  const at0: [number, number, number] = [b.mine.x, 0.5, b.mine.z];
  b.link.hit(c.link.me, [6000, 0, 0], at0);
  await sleep(30);
  b.link.hit(c.link.me, [2000, 0, 0], at0);
  await sleep(60);
  c.link.hit(b.link.me, [-5000, 0, 0], at0);
  await sleep(500);
  // What each car felt: its own contacts and what the link handed on, along x.
  const onC = 5000 + (felt.get(c.link.me)?.[0] ?? 0), onB = -8000 + (felt.get(b.link.me)?.[0] ?? 0);
  check(Math.abs(onB + onC) < 900 && Math.abs(onB) < 9000 && Math.abs(onC) > 7000, `a crash felt as ${onB.toFixed(0)} and ${onC.toFixed(0)} N·s by the two in it`);
}

// The host leaves: someone else drives the bots on.
const bots = B[0].link.grid.filter((id) => id >= BOT_ID);
const [left] = B.splice(0, 1);
everyone.splice(everyone.indexOf(left), 1);
for (const d of B) d.farStep = [], (d.step = []), (d.err = []);
left.link.leave();
await sleep(2500);
{
  const next = B.find((d) => d.link.runsBots);
  if (process.env.DEBUG) for (const d of B) console.log(d.name, d.link.me, 'host', d.link.host, 'bots', d.link.runsBots, d.link.connected, d.link.racers.map((r) => r.id).join());
  check(!!next && B.filter((d) => d.link.runsBots).length === 1 && next.link.host === next.link.me, `the host left, ${next?.name} has the bots and ${B.find((d) => d.link.host === d.link.me)?.name} the room`);
  check(B.every((d) => d.link.left.has(left.link.me) && d.link.left.size === 1 && d.link.racers.some((r) => r.id === left.link.me)), 'everyone knows whose car to clear away, and still has the name');
  // (Only cars close by are measured, and just now there may be none.)
  const taken = () => B.filter((d) => d !== next).flatMap((d) => d.step);
  await until(() => taken().length > 100, 12000);
  const steps = taken(), jump = Math.max(...steps);
  check(steps.length > 100 && jump < 1, `the bots drive on: worst step ${(jump * 100).toFixed(0)} cm off in a frame (${bots.length} bots)`);
}

// A lost connection.
{
  const d = A[4], me = d.link.me;
  let heard = 0;
  d.link.on((w) => (heard += w === 'racers' ? 1 : 0));
  d.away = Infinity;
  d.link.cut();
  const off = await until(() => !d.link.connected, 500), back = await until(() => d.link.connected, 5000);
  d.away = d.link.now() + 1;
  for (const o of A) if (o !== d) o.was.delete(me);
  check(off && back && d.link.me === me && d.link.phase === 'race' && heard >= 2, 'a dropped driver is back in the same car');
}

check(await until(() => A.every((d) => d.link.phase === 'results'), 40_000), 'room A has its results');
{
  const r = A[0].link.results, grid = A[0].link.grid;
  check(r.length === 10 && r.every((s, i) => s.id === grid[i] && s.state === 'finished'), 'in the order they really finished');
  const times = r.map((s) => s.time), wrong = r.map((s, i) => { let lo = 0, hi = 200; while (hi - lo > 1e-4) { const m = (lo + hi) / 2; if (truth(i, m, real) < LAP) lo = m; else hi = m; } return Math.abs(s.time - hi); });
  check(times.every((t, i) => !i || t >= times[i - 1]) && Math.max(...wrong) < 0.05, `times right to ${(Math.max(...wrong) * 1000).toFixed(0)} ms (winner ${times[0].toFixed(3)} s, last +${r[9].gap.toFixed(3)})`);
  check(new Set(A.map((d) => JSON.stringify(d.link.results))).size === 1 && A[3].link.points.get(grid[0])! >= 25, 'the same on every screen, with points');
}
{
  const q = (k: 'err' | 'ahead' | 'aside' | 'step', p: number) => at(A.flatMap((d) => d[k]), p), n = A.reduce((a, d) => a + d.step.length, 0);
  console.log(`     ${n} close cars drawn (ping ${Math.min(...A.map((d) => d.link.ping))} to ${Math.max(...A.map((d) => d.link.ping))} ms, ${A.reduce((a, d) => a + d.net.lost, 0)} messages lost, slowest frame of the ten games together ${busy.toFixed(1)} ms)`);
  console.log(`     off from where they really were: typically ${(q('err', 0.5) * 100).toFixed(0)} cm, 95% within ${(q('err', 0.95) * 100).toFixed(0)} cm (along ${(q('ahead', 0.95) * 100).toFixed(0)}, sideways ${(q('aside', 0.95) * 100).toFixed(0)}), 99% ${(q('err', 0.99) * 100).toFixed(0)}, worst ${(q('err', 1) * 100).toFixed(0)}`);
  console.log(`     step from frame to frame off by: 95% ${(q('step', 0.95) * 100).toFixed(1)} cm, 99% ${(q('step', 0.99) * 100).toFixed(1)}, worst ${(q('step', 1) * 100).toFixed(1)}`);
  // Along the road the clocks count: each is right to about 8 ms (the way there and the way back are not equally long,
  // which nobody can measure), so two may be 16 ms apart, and that is 1.4 m at 300 km/h. Sideways there is no such excuse.
  check(q('ahead', 0.95) < 1.8 && q('aside', 0.95) < 0.4, 'cars side by side are where they should be');
  // A frame's step at 300 km/h is 140 cm. The worst come after a lost message in the middle of full braking.
  check(q('step', 0.95) < 0.12 && q('step', 0.99) < 0.25 && q('step', 1) < 1, 'and move without a jerk');
}
A.find((d) => d.link.host === d.link.me)!.link.again();
check(await until(() => A.every((d) => d.link.phase === 'lobby'), 2000), 'back in the lobby');
clearInterval(noise);
rude.close();

// A public room, a watcher, and what the list says.
{
  const p = await driver('Public', null), list = (await (await fetch(`${HTTP}/api/rooms`)).json()) as { circuits: { code: string; left: number; phase: string; settings: { laps: number } }[] };
  const q = await driver('Second', null);
  check(list.circuits.length === 1 && list.circuits[0].code === p.link.code && list.circuits[0].left === 9 && list.circuits[0].settings.laps === 3 && q.link.code === p.link.code, 'quick play: listed, and the next one lands in the same room');
  p.link.start();
  await until(() => q.link.phase === 'grid', 2000);
  const w = await driver('Watcher', p.link.code);
  check(w.link.watching && w.link.grid.length === 10 && !q.link.watching, 'who comes in during a race watches');
  for (const d of [p, q, w]) d.link.leave();
}
check((await fetch(`${HTTP}/api/health`)).ok && server.exitCode === null, 'the server is still well after all the rubbish');
clearInterval(loop);
for (const d of everyone) d.link.leave();
console.log(bad ? `${bad} failed` : `all good in ${(performance.now() / 1000).toFixed(0)} s`);
stop();
process.exit(bad ? 1 : 0);
