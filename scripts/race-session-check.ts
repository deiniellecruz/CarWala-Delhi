/**
 * Whole circuit races without a screen: the real physics, rules, bots, pit stops and weather (src/race), on the
 * real track, as fast as the machine goes. Checks that everyone finishes or is out for a stated reason, that nobody
 * gets stuck, that laps, stops and places add up, and that better drivers are quicker.
 *
 *   node --import ./scripts/traffic-sim-hooks.mjs scripts/race-session-check.ts           all races, side by side, cut short
 *   ... scripts/race-session-check.ts --long                                              the same at full length (10 laps, up to 10 cars): minutes
 *   ... scripts/race-session-check.ts --race 3 [--seed 7] [--log] [--trace] [--alone] [--car f1]                         one of them, with its story
 *   ... scripts/race-session-check.ts --rules                                         the referee alone
 *   ... scripts/race-session-check.ts --perf [car ids]                                    measures the cars anew (src/race/bots/abilities.ts)
 */
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { CARS, carById } from '../src/cars/catalog.ts';
import { Track } from '../src/circuit/Track.ts';
import { addColliders } from '../src/circuit/colliders.ts';
import { LocalLink } from '../src/race/link/local.ts';
import { nextTyre } from '../src/race/bots/strategy.ts';
import { weatherAt } from '../src/race/weather.ts';
import { Referee, type Sight } from '../src/race/rules.ts';
import type { RaceNews, RaceSettings } from '../src/race/types.ts';
import { SimBridge, Surface } from '../src/sim/SimBridge.ts';

const HZ = 120, FPS = 60;
const args = process.argv.slice(2), has = (k: string) => args.includes(k), opt = (k: string) => (has(k) ? args[args.indexOf(k) + 1] : undefined);
const file = (p: string) => new URL(`../${p}`, import.meta.url).pathname;

interface Race extends Partial<RaceSettings> {
  name: string;
  car: string;
  seed: number;
  /** What it is cut down to unless `--long`: the short round has to end within about a minute. */
  short?: Partial<RaceSettings>;
  /** Run with bots of each of the three levels, and compared. */
  levels?: boolean;
  /** Every car is damaged as badly as can be, and on fire, from 8 s on: all must still get home. */
  ruin?: boolean;
}
const RACES: Race[] = [
  { name: '1 lap, dry, crash', car: 'raftaar', seed: 11, laps: 1, weather: 'dry', contact: 'crash' },
  { name: '3 laps, dry, crash, any car', car: 'creta', seed: 12, laps: 3, weather: 'dry', contact: 'crash', short: { fill: 7 } },
  { name: '3 laps, changeable, ghost', car: 'raftaar', seed: 13, laps: 3, weather: 'changeable', contact: 'ghost', fill: 6 },
  { name: '3 laps, F1, rain, crash', car: 'f1', seed: 14, laps: 3, weather: 'rain', contact: 'crash', vehicles: 'f1', fill: 8, short: { fill: 5 } },
  { name: '10 laps, dry, stop needed', car: 'raftaar', seed: 15, laps: 10, weather: 'dry', contact: 'crash', mustStop: true, fill: 6, short: { fill: 3 } },
  { name: '10 laps, F1, changeable', car: 'f1', seed: 16, laps: 10, weather: 'changeable', contact: 'crash', vehicles: 'f1', botSkill: 2, fill: 6, short: { laps: 5, fill: 4 } },
  { name: '3 laps, bikes, dry', car: 'bullet', seed: 17, laps: 3, weather: 'dry', contact: 'crash', vehicles: 'bikes', fill: 6 },
  { name: '10 laps, ghost, storm', car: 'toofan', seed: 18, laps: 10, weather: 'storm', contact: 'ghost', botSkill: 0, fill: 5, short: { laps: 4, fill: 4 } },
  { name: '1 lap, each level of bots', car: 'raftaar', seed: 19, laps: 1, weather: 'dry', contact: 'ghost', vehicles: 'same', fill: 5, levels: true },
  { name: '4 laps, all burning wrecks', car: 'raftaar', seed: 20, laps: 4, weather: 'dry', contact: 'ghost', fill: 6, ruin: true },
];

/** The physics, straight from the file. */
async function physics(): Promise<SimBridge> {
  const { instance } = await WebAssembly.instantiate(readFileSync(file('src/sim/generated/carwala_sim.wasm')), {});
  const ex = instance.exports as unknown as { sim_init(dt: number): void };
  ex.sim_init(1 / HZ);
  return new (SimBridge as unknown as new (ex: unknown, dt: number) => SimBridge)(ex, 1 / HZ);
}

/** The circuit's own colliders; `--strip`: a coarse stand-in, to tell a fault of theirs from one of ours. */
async function ground(track: Track, sim: SimBridge) {
  if (!has('--strip')) return void addColliders(track, sim);
  const step = 3, n = Math.floor(track.length / step), across: number[] = [];
  for (let d = -46; d <= 30; d += 2) across.push(d);
  const w = across.length, pos = new Float32Array((n + 1) * w * 3), by = new Map<number, number[]>();
  const p = track.at(0);
  for (let i = 0; i <= n; i++) {
    track.at(i * step, p);
    for (let j = 0; j < w; j++) {
      const x = p.x + p.dz * across[j], z = p.z - p.dx * across[j], o = (i * w + j) * 3;
      pos[o] = x;
      pos[o + 1] = track.height(x, z, i * step);
      pos[o + 2] = z;
      if (!i || !j) continue;
      const a = (i - 1) * w + j - 1, b = a + 1, c = i * w + j - 1, d = c + 1, on = track.locate(x - p.dz, z + p.dx, i * step).on;
      const kind = on === 'grass' ? Surface.Grass : on === 'gravel' ? Surface.Gravel : on === 'kerb' ? Surface.Kerb : Surface.Asphalt;
      let t = by.get(kind);
      if (!t) by.set(kind, (t = []));
      t.push(a, d, b, a, c, d);
    }
  }
  for (const [kind, idx] of by) sim.addTrimesh(pos, new Uint32Array(idx), kind as Surface);
  for (const side of [1, -1] as const) for (let s = 0; s < track.length; s += 6) {
    track.at(s, p);
    const d = track.wall(s, side) * side, x = p.x + p.dz * d, z = p.z - p.dx * d;
    if (side < 0 && (s > track.pit.enter - 40 || s < track.pit.exit + 40)) continue;
    const yaw = Math.atan2(p.dx, p.dz);
    sim.addBox([0.2, 1, 3.2], [x, track.height(x, z, s) + 0.6, z], [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)]);
  }
}

async function perf(ids: string[]) {
  const { measure } = await import('../src/race/bots/perf.ts'), { fitRaceCar } = await import('../src/race/setup.ts');
  const { ABILITIES } = await import('../src/race/bots/abilities.ts');
  for (const def of CARS) {
    if (ids.length && !ids.includes(def.id)) continue;
    const sim = await physics();
    fitRaceCar(sim, def, 0, 'medium', 0);
    const a = measure(sim, () => sim.step());
    ABILITIES[def.id] = a;
    console.log(def.id.padEnd(9), `top ${(a.top * 3.6).toFixed(0)} km/h, brakes ${a.brk[6]} (30 m/s) ${a.brk[12]} (60), corners ${a.lat[2]} (10) ${a.lat[6]} (30) ${a.lat[12]} (60), pulls ${a.acc[2]}, ${a.acc[8]}`);
  }
  const head = readFileSync(file('src/race/bots/abilities.ts'), 'utf8').split('export const')[0];
  writeFileSync(file('src/race/bots/abilities.ts'), `${head}export const ABILITIES: Record<string, Ability> = {\n${Object.entries(ABILITIES).map(([k, v]) => `  ${k}: ${JSON.stringify(v).replace(/"/g, '').replace(/,/g, ', ').replace(/:/g, ': ')},\n`).join('')}};\n`);
}

async function race(r: Race, log: boolean) {
  // Time runs as the race does, chance as the seed says.
  let clock = 0, a = r.seed;
  performance.now = () => clock;
  Math.random = () => ((a = (a * 16807) % 2147483647) - 1) / 2147483646;
  const timers: (() => void)[] = [];
  globalThis.setInterval = ((f: () => void) => (timers.push(f), 0)) as unknown as typeof setInterval;
  const real = process.hrtime.bigint;

  const { Field } = await import('../src/race/rivals/Field.ts');
  const track = Track.parse(JSON.parse(readFileSync(file('public/circuits/buddh.json'), 'utf8')));
  const sim = await physics();
  await ground(track, sim);
  const link = new LocalLink({ name: 'You', car: r.car }, r), bad: string[] = [], tell = (s: string) => log && console.log(`${link.now().toFixed(1).padStart(7)}  ${s}`);
  // (The player picks the set a bot would.)
  const w0 = weatherAt(link.seed, link.settings.weather, link.settings.hour, 0), you = link.racers.find((x) => !x.bot);
  if (you) you.tyre = nextTyre(link.settings, w0.line, link.settings.laps, 0, 105);
  link.start();
  const who = (id: number) => link.racers.find((x) => x.id === id)?.name ?? `${id}`;
  const laps = new Map<number, number[]>(), out = new Map<number, string>(), pens = new Map<number, number>();
  let stops = 0, crashes = 0, resets = 0, worst = 0, driving = 0n, frames = 0, passes = 0, finishes = 0;
  const news = (n: RaceNews) => {
    if (n.t === 'lap') {
      const l = laps.get(n.id) ?? [];
      l.push(n.time);
      laps.set(n.id, l);
      if (l.length !== n.lap) bad.push(`${who(n.id)}: lap ${n.lap} told as number ${l.length}`);
      tell(`${who(n.id)} lap ${n.lap} ${n.time.toFixed(2)}${n.fastest ? ' fastest' : ''}`);
    } else if (n.t === 'out') {
      out.set(n.id, n.why);
      tell(`${who(n.id)} out: ${n.why}`);
    } else if (n.t === 'pit') {
      if (!n.in) stops++;
      tell(`${who(n.id)} ${n.in ? 'comes in' : `out again after ${n.seconds!.toFixed(1)} s on ${n.tyre}`}`);
    } else if (n.t === 'penalty') {
      pens.set(n.id, (pens.get(n.id) ?? 0) + n.seconds);
      tell(`${who(n.id)} +${n.seconds} s: ${n.why}`);
    } else if (n.t === 'finish') {
      finishes++;
      tell(`${who(n.id)} finishes, place ${n.place}`);
    }
  };
  const field = new Field(link, track, sim, {
    news,
    crash: (c, dv) => {
      crashes++;
      if (dv < 4) return;
      const o = field.cars.find((x) => x.index === c.blowBy);
      tell(`${who(c.id)} hit, ${dv.toFixed(1)} m/s at ${c.s.toFixed(0)}/${c.d.toFixed(1)}/${(c.speed * 3.6).toFixed(0)} by ${o ? `${who(o.id)} ${o.s.toFixed(0)}/${o.d.toFixed(1)}/${(o.speed * 3.6).toFixed(0)}` : 'the wall'}`);
    },
    part: (c, b) => tell(`${who(c.id)} loses part ${b}`),
    fire: (c, on) => tell(`${who(c.id)} ${on ? 'on fire' : 'fire out'}`),
    placed: (c) => {
      resets++;
      tell(`${who(c.id)} put back at ${c.s.toFixed(0)}`);
    },
  });
  // Nobody at the wheel of the player's car: a bot takes it.
  if (field.mine) field.mine.auto = true;
  // (Once the player is home the room calls the race for the bots behind: to time all of them, the player comes last.)
  if (field.mine && r.levels) (field.mine.driver as unknown as { push(): number }).push = () => 0.78;
  if (field.mine && opt('--push')) (field.mine.driver as unknown as { form: number; push(): number }).push = () => +opt('--push')!;
  link.loaded();
  let ruined = false;
  const still = new Map<number, number>(), wide = new Map<number, number>(), astray = new Map<number, boolean>(), order = new Map<number, number>();
  for (let n = 0; link.phase !== 'results' && n < FPS * 60 * 45; n++) {
    clock += 1000 / FPS;
    if (n % 12 === 0) for (const f of timers) f();
    for (let i = 0; i < HZ / FPS; i++) {
      const q = real();
      field.step(1 / HZ);
      driving += real() - q;
      sim.step();
    }
    if (log) for (const c of field.cars) {
      const off = !c.gone && (c.on === 'grass' || c.on === 'gravel'), was = astray.get(c.id) ?? false;
      if (off && !was) tell(`${who(c.id)} off the road at ${c.s.toFixed(0)}/${c.d.toFixed(1)}/${(c.speed * 3.6).toFixed(0)}, last hit ${Math.min(99, c.hitAgo).toFixed(0)} s ago, grip ${c.grip.toFixed(2)}`);
      astray.set(c.id, off);
    }
    if (r.ruin && !ruined && link.now() > 8) {
      ruined = true;
      for (const c of field.cars) {
        Object.assign(c.damage, { front: 1, rear: 1, left: 1, right: 1, engine: 1, lost: 0x1ff, fire: true });
        c.sim.setDamageForces(c.damage);
      }
    }
    const q = real();
    field.frame(1 / FPS);
    driving += real() - q;
    frames++;
    for (const c of field.cars) {
      const over = c.entry.limits;
      if (over > (wide.get(c.id) ?? 0)) tell(`${who(c.id)} over the limits at ${c.s.toFixed(0)}, ${c.d.toFixed(1)} m, ${(c.speed * 3.6).toFixed(0)} km/h (${c.def.id})`);
      wide.set(c.id, over);
      if (!Number.isFinite(c.x + c.y + c.z)) {
        bad.push(`${who(c.id)}: position lost`);
        n = 1e9;
      }
      if (c.gone || link.now() < 3) continue;
      const t = Math.abs(c.speed) < 1 && c.stop.stage === 'none' && c.entry.state === 'racing' ? (still.get(c.id) ?? 0) + 1 / FPS : 0;
      still.set(c.id, t);
      worst = Math.max(worst, t);
    }
    if (n % 60 === 0) {
      field.ref.standings().forEach((e, i) => {
        if (order.has(e.id) && order.get(e.id)! > i && e.state === 'racing') passes++;
        order.set(e.id, i);
      });
      if (has('--tyres') && n % 600 === 0) tell(field.cars.map((c) => `${who(c.id).slice(0, 4)} ${[0, 1, 2, 3].map((i) => (c.sim.race[i * 6] * 100).toFixed(0)).join('/')} ${[0, 1, 2, 3].map((i) => c.sim.race[i * 6 + 1].toFixed(0)).join('/')} g${c.grip.toFixed(2)}`).join(' | '));
      if (has('--trace')) tell(field.cars.map((c) => `${who(c.id)}:${c.s.toFixed(0)}/${c.d.toFixed(1)}/${(c.speed * 3.6).toFixed(0)}`).join(' '));
    }
    if (n % 600 === 0) await new Promise((r) => setImmediate(r));
  }
  link.leave();

  // What must hold.
  const set = link.settings, res = link.results;
  if (link.phase !== 'results') bad.push('the race never ended');
  if (res.length !== field.cars.length) bad.push(`${res.length} results for ${field.cars.length} cars`);
  for (const s of res) {
    const l = laps.get(s.id)?.length ?? 0;
    if (s.state === 'racing') bad.push(`${who(s.id)}: neither finished nor out`);
    if (s.state === 'out' && !out.get(s.id)) bad.push(`${who(s.id)}: out without a reason`);
    if (s.state === 'out' && (r.ruin || out.get(s.id) !== 'Out of time')) bad.push(`${who(s.id)} did not get home: ${out.get(s.id)}`);
    if (l > set.laps) bad.push(`${who(s.id)}: ${l} laps in a race of ${set.laps}`);
    if (s.id === res[0].id && s.lap !== set.laps) bad.push(`winner has ${s.lap} laps`);
  }
  const done = res.filter((s) => s.state === 'finished');
  for (let i = 1; i < done.length; i++) if (done[i].lap === done[i - 1].lap && done[i].time < done[i - 1].time - 0.01) bad.push(`places ${i} and ${i + 1} the wrong way round`);
  if (done.length < field.cars.length * 0.6) bad.push(`only ${done.length} of ${field.cars.length} finished`);
  if (worst > 15) bad.push(`someone stood for ${worst.toFixed(0)} s`);
  if (set.mustStop && done.some((s) => s.stops < 1)) bad.push('a finisher without the compulsory stop');
  if (set.laps >= 5 && set.mustStop && !stops) bad.push('nobody stopped');
  if (r.ruin) for (const c of field.cars) if (!stops || Math.max(c.damage.front, c.damage.engine) > 0.5) bad.push(`${who(c.id)} was never repaired: ${JSON.stringify(c.damage)}`);
  const best = res.map((s) => s.best).filter((x) => x > 0);
  if (has('--alone')) for (const c of field.cars) tell(`plan ${c.driver.plan.time.toFixed(1)} s, wear ${[0, 1, 2, 3].map((i) => (c.sim.race[i * 6] * 100).toFixed(0)).join('/')}`);
  const text = `${r.name.padEnd(30)} ${done.length}/${field.cars.length} home, ${stops} stops, ${passes} passes, ${crashes} knocks, ${resets} resets, best ${Math.min(...best).toFixed(1)}..${Math.max(...best).toFixed(1)} s, penalties ${[...pens.values()].reduce((x, y) => x + y, 0)} s, bots ${(Number(driving) / frames / 1e6).toFixed(3)} ms a frame`;
  field.dispose();
  // (The bots' own: the player's car has a driver of the middle level.)
  const quick = res.filter((s) => s.id !== link.me && s.last > 0);
  return { text, bad, lap: quick.reduce((x, s) => x + s.last, 0) / quick.length };
}

/** The referee by itself: what it must not be talked into. */
function rules(): string[] {
  const L = 5000, lap = { length: L, sectors: [2000, 3500] as const }, bad: string[] = [], dt = 1 / 60;
  const ok = (what: string, is: boolean) => is || bad.push(what);
  const race = (laps: 1 | 3 | 5, mustStop = false) => {
    const told: RaceNews[] = [], ref = new Referee(lap, { laps, mustStop, damage: 'full' }, (n) => told.push(n));
    let t = 0;
    const q: Sight = { s: 0, v: 0, off: false, inTheWay: true, pit: false, speed: 0 };
    /** Drives `e` by `m` metres at `v` m/s (negative: backwards). */
    const go = (e: ReturnType<Referee['add']>, m: number, v: number, off = false) => {
      let at = e.s;
      for (let d = 0; d < Math.abs(m); d += Math.abs(v) * dt) {
        at = (((at + v * dt) % L) + L) % L;
        t += dt;
        ref.see(e, Object.assign(q, { s: at, v, speed: Math.abs(v), off }), t, dt);
      }
    };
    return { ref, told, go, now: () => t, q, laps: (id: number) => told.filter((n) => n.t === 'lap' && n.id === id).length };
  };
  {
    const r = race(3), a = r.ref.add(1, L - 9, 'soft');
    r.go(a, 9 + L * 2 + 50, 50);
    ok('two laps driven are two laps', a.lap === 2 && r.laps(1) === 2);
    r.go(a, 200, -20);
    r.go(a, 200, 20);
    ok('back over the line and forth again counts nothing', a.lap === 2);
    ok('driving backwards is noticed', a.gone < 2 * L + 80);
    ok('lap time is right', Math.abs(a.last - 100) < 0.2);
    ok('sectors add up', Math.abs(a.splits[0] + a.splits[1] + a.splits[2] - a.last) < 0.2 || a.sector > 0);
  }
  {
    const r = race(3), a = r.ref.add(1, L - 9, 'soft');
    r.go(a, 500, -20);
    r.go(a, 520, 20);
    ok('reversing round from the grid is no lap', a.lap === 0);
    // Across the infield, from 600 to 4500.
    r.go(a, 600, 50);
    for (let i = 0; i < 300; i++) r.ref.see(a, Object.assign(r.q, { s: 4500 + i * 0.8, v: 48, speed: 48, off: false }), r.now() + i * dt, dt);
    ok('a short cut over the infield is no lap', a.lap === 0 && a.stray > 4);
    r.ref.moved(a, a.s);
    ok('put back where it left', a.stray === 0 && a.s < 700);
  }
  {
    const r = race(5), a = r.ref.add(1, L - 9, 'soft');
    r.go(a, 1000, 50);
    for (let i = 0; i < 4; i++) {
      r.go(a, 60, 50, true);
      r.go(a, 100, 50);
    }
    ok('four times over the limits: 10 s', a.limits === 4 && a.penalty === 10 && a.invalid);
    r.go(a, 40, 25, true);
    r.ref.bumped(1);
    ok('a time that was deleted is no best', a.best === 0);
  }
  {
    const r = race(3), a = r.ref.add(1, L - 9, 'soft');
    r.ref.waiting(a, 0.2);
    ok('settling on the grid is no jump', a.penalty === 0);
    r.ref.waiting(a, 0.6);
    r.ref.waiting(a, 2);
    ok('jump start costs 5 s, once', a.penalty === 5);
  }
  {
    const r = race(1), a = r.ref.add(1, L - 9, 'soft'), b = r.ref.add(2, L - 17, 'soft');
    r.go(b, 2500, 50);
    r.go(a, 9 + L, 60);
    ok('first over the line at the distance wins', a.state === 'finished' && r.ref.standings()[0] === a);
    ok('blue flags only for those a lap down', !r.ref.blue(b));
    r.ref.clock(r.now() + 61);
    ok('60 s after the winner it is over', b.state === 'out' && r.ref.over && b.why !== '');
  }
  {
    const r = race(5, true), a = r.ref.add(1, L - 9, 'medium');
    r.go(a, 9 + L * 5 + 5, 50);
    ok('no stop where one is due: 30 s', a.penalty === 30 && a.fined === 30 && a.lap === 5);
  }
  return bad;
}

if (has('--rules')) {
  const bad = rules();
  for (const b of bad) console.log(`   WRONG: ${b}`);
  console.log(bad.length ? 'rules: wrong' : 'rules fine');
  process.exit(bad.length ? 1 : 0);
} else if (has('--perf')) await perf(args.filter((x) => carById(x)?.id === x));
else if (opt('--race')) {
  const r = { ...RACES[+opt('--race')! - 1] };
  if (r.short && !has('--long')) Object.assign(r, r.short, r.short.laps ? { name: r.name.replace(/^\d+ laps?/, `${r.short.laps} laps`) } : null);
  if (opt('--seed')) r.seed = +opt('--seed')!;
  if (has('--alone')) r.fill = 0;
  if (opt('--wear')) r.wear = opt('--wear') as RaceSettings['wear'];
  if (opt('--car')) r.car = opt('--car')!;
  let { text, bad } = r.levels ? { text: '', bad: [] as string[] } : await race(r, has('--log') || has('--trace'));
  if (r.levels) {
    const lap: number[] = [];
    for (const botSkill of [0, 1, 2] as const) {
      const q = await race({ ...r, botSkill }, has('--log'));
      lap.push(q.lap);
      bad.push(...q.bad);
    }
    text = `${r.name.padEnd(30)} ${lap.map((x) => x.toFixed(1)).join(', ')} s on average`;
    if (!(lap[0] > lap[1] + 1 && lap[1] > lap[2] + 1)) bad.push('better bots are not clearly quicker');
  }
  console.log(text);
  for (const b of bad) console.log(`   WRONG: ${b}`);
  process.exit(bad.length ? 1 : 0);
} else {
  const next = RACES.map((_, i) => i + 1).sort((a, b) => RACES[b - 1].laps! - RACES[a - 1].laps!), t0 = Date.now();
  let failed = 0;
  const wrong = rules();
  for (const b of wrong) console.log(`   WRONG: ${b}`);
  console.log(wrong.length ? 'rules: wrong' : 'rules fine');
  const work = async () => {
    for (let i; (i = next.shift()); ) {
      const k = i;
      await new Promise<void>((done) => {
        const p = spawn(process.execPath, ['--import', './scripts/traffic-sim-hooks.mjs', 'scripts/race-session-check.ts', '--race', `${k}`, ...args], { cwd: file(''), stdio: ['ignore', 'pipe', 'inherit'] });
        let out = '';
        p.stdout.on('data', (d) => (out += d));
        p.on('close', (code) => {
          if (code) failed++;
          process.stdout.write(out || `race ${k}: no answer\n`);
          done();
        });
      });
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, Math.max(2, availableParallelism() >> 1)) }, work));
  if (wrong.length) failed++;
  console.log(failed ? `${failed} of ${RACES.length} races went wrong` : `all ${RACES.length} races fine`, `(${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  process.exit(failed ? 1 : 0);
}
