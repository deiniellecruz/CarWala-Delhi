/**
 * What people say (src/city/barkLines.ts, Barks.ts) and how much of it: every line can be said and is there once;
 * nothing comes round again too soon; and on a drive with the real traffic and crowd the city talks now and
 * then, not all the time.
 *
 *   node scripts/voice-check.ts [--list: every line heard on the drives] [--clips: fail while lines are not recorded] [--seed=n]
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
(globalThis as { realMeshes?: boolean }).realMeshes = true;
await import('./traffic-sim-hooks.mjs');
const list = process.argv.includes('--list'), strict = process.argv.includes('--clips');
let st = 11 + (Number(process.argv.find((a) => a.startsWith('--seed='))?.slice(7)) || 0);
Math.random = () => {
  st = (st + 0x6d2b79f5) | 0;
  let t = Math.imul(st ^ (st >>> 15), 1 | st);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
// (No browser here: pictures are painted on nothing, and the subtitle is what the drive below reads.)
const nothing: unknown = new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => 0 : nothing), apply: () => nothing, set: () => true });
let shown = '';
const el = { width: 0, height: 0, style: {}, classList: { add() {}, remove() {} }, getContext: () => nothing, addEventListener() {}, set innerHTML(s: string) { shown = s; } };
Object.assign(globalThis, { window: {}, document: { createElement: () => el, body: { append() {} } } });

const { Barks, feminine } = await import('../src/city/Barks.ts');
const { LINES, MEN_ONLY, SCRIPTED } = await import('../src/city/barkLines.ts');
const { VOICE_CLIPS } = await import('../src/city/voiceClips.ts');
const { RoadGraph } = await import('../src/world/delhi/RoadGraph.ts');
const { Traffic } = await import('../src/city/Traffic.ts');
const { Crowd } = await import('../src/city/Crowd.ts');
const THREE = await import('three/webgpu');

let failed = 0;
const check = (ok: boolean, what: string) => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
};
const dt = 1 / 20;

// --- The lines ---------------------------------------------------------------------------------------------------
{
  const roman = new Map<string, string>(), hindi = new Map<string, string>(), twice: string[] = [], bad: string[] = [], thin: string[] = [], wrong: string[] = [];
  const need: { line: string; deva: string; g: 'm' | 'f' }[] = [], events = new Set(Object.values(LINES).flatMap((t) => Object.keys(t)));
  const add = (r: string, d: string, where: string, men: boolean) => {
    const k = r.toLowerCase().replace(/[^a-z]/g, ''), h = d.replace(/[^\u0900-\u097f]/g, '');
    if (roman.has(k) || hindi.has(h)) twice.push(`${r} (${where}, ${roman.get(k) ?? hindi.get(h)})`);
    roman.set(k, where);
    hindi.set(h, where);
    if (r.length > (men ? 60 : 50) || !/^[\u0900-\u097f ,!?-]+$/.test(d) || !/^[A-Za-z ,!?-]+$/.test(r)) bad.push(`${r} | ${d}`);
    need.push({ line: r, deva: d, g: 'm' });
    if (men) return;
    // As a woman says it, to a man and to another woman: both spellings change, or neither.
    for (const her of [false, true]) {
      const [fr, fd] = feminine(r, d, her);
      if ((fr === r) !== (fd === d)) wrong.push(`${r} -> ${fr} / ${fd}`);
      if (!need.some((n) => n.g === 'f' && n.line === fr)) need.push({ line: fr, deva: fd, g: 'f' });
    }
  };
  const total: Record<string, number> = {};
  for (const e of events) {
    for (const [level, t] of Object.entries(LINES)) for (const [r, d] of t[e as 'hit'] ?? []) add(r, d, `${e}, ${level}`, MEN_ONLY.includes(e as 'hit')), (total[e] = (total[e] ?? 0) + 1);
    if ((LINES.clean[e as 'hit'] ?? []).length < 8) thin.push(e);
  }
  for (const [r, d] of SCRIPTED) add(r, d, 'scripted', true);
  console.log(`  ${roman.size} lines: ${Object.entries(total).map(([e, n]) => `${e} ${n}`).join(', ')}, scripted ${SCRIPTED.length}`);
  check(!twice.length, `no line is there twice${twice.map((t) => `; ${t}`).join('')}`);
  check(!bad.length, `each is short, with its Devanagari${bad.map((t) => `; ${t}`).join('')}`);
  check(!wrong.length, `a woman says them as a woman does${wrong.map((t) => `; ${t}`).join('')}`);
  check(!thin.length, `every event has eight clean lines or more${thin.length ? `; not ${thin.join(', ')}` : ''}`);
  // Clips: named after what was read out, so a line whose Devanagari has changed needs a new one.
  const missing = need.filter((n) => !VOICE_CLIPS[n.line]), stale = need.filter((n) => VOICE_CLIPS[n.line] && (VOICE_CLIPS[n.line] !== createHash('sha1').update(n.deva).digest('hex').slice(0, 10) || !existsSync(new URL(`../public/voices/${n.g}/${VOICE_CLIPS[n.line]}.mp3`, import.meta.url))));
  check(!stale.length, `${need.length - missing.length} clips are there and say what the line says${stale.map((n) => `; ${n.line} (${n.g})`).join('')}`);
  if (strict) check(!missing.length, `every line is recorded in each voice that says it (${missing.length} clips to make)`);
  else if (missing.length) console.log(`TODO ${missing.length} clips are not recorded yet, for ${new Set(missing.map((n) => n.line)).size} lines: run scripts/voices/build-voices.py`);
  // Others who use the lines by name.
  const known = new Set([...Object.values(LINES).flatMap((t) => Object.values(t).flat()), ...SCRIPTED].map(([r]) => r)), src = (f: string) => readFileSync(new URL(`../src/game/${f}.ts`, import.meta.url), 'utf8');
  const rivals = [...src('RaceFeel').matchAll(/\{ line: '([^']+)'/g)].map((x) => x[1]), scene = [...src('Kidnap').matchAll(/^  (?:grab|seth): \[(.*)\],$/gm)].flatMap((x) => [...x[1].matchAll(/'([^']+)'/g)].map((y) => y[1]));
  const lost = [...rivals.filter((l) => !known.has(l) || !VOICE_CLIPS[l]), ...scene.filter((l) => !known.has(l))];
  check(rivals.length > 10 && scene.length > 5 && !lost.length, `the race rivals' ${rivals.length} lines and the kidnapping's ${scene.length} are among them${lost.map((l) => `; not ${l}`).join('')}`);
}

// --- Who may speak -----------------------------------------------------------------------------------------------
{
  const barks = new Barks();
  barks.level = 'gaali';
  barks.online = false;
  let t = 0, shots = 0, loudest = 0;
  barks.clipPlayer = async (_u: string, _r: number, _x?: number, _z?: number, loud = 1) => ((loudest = Math.max(loudest, loud)), 0);
  const wait = (s: number) => {
    for (const end = t + s; t < end; t += dt) barks.update(dt, 0, 0, shots);
  };
  const says = (ev: string, d = 5) => {
    shown = '';
    barks.say(ev as never, 'ped', false, d, 0);
    return !!shown;
  };
  check(says('greet') && !says('greet') && !says('nearMiss') && !says('fightShout'), 'one voice at a time');
  check(says('pedHit') && !says('hit'), 'somebody hit is heard over it, and that makes two at most');
  wait(120);
  check(!says('greet', 20) && !says('nearMiss', 40) && says('greet', 8), 'small talk is heard close by only');
  wait(6);
  check(!says('ask') && !says('blocking') && says('hit'), 'a hit does not wait for the silence the others do');
  wait(120);
  shots++;
  wait(dt);
  loudest = 0;
  check(!says('greet') && !says('nearMiss') && says('fightScatter') && loudest < 0.5, 'nobody chats while guns are fired, and what is said is quieter');
  wait(120);
  let n = 0;
  for (const end = t + 600; t < end; wait(0.5)) if (says(['hit', 'pedHit', 'smash', 'nearMiss', 'fightShout'][Math.floor(Math.random() * 5)])) n++;
  check(n / 10 < 3, `${(n / 10).toFixed(1)} lines a minute when something happens twice a second for ten minutes`);
  // (An "arre" in front or a "samjhe?" behind, on lines without a recording, doesn't make it another line.)
  const heard = new Map<string, number>(), all = Object.values(LINES).flatMap((q) => q.thelaHit ?? []).map(([r]) => r);
  let again = Infinity;
  for (let i = 0; i < 1200; i++) {
    wait(5);
    if (!says('thelaHit')) continue;
    const said = shown.toLowerCase(), l = all.find((r) => said.includes(r.toLowerCase()))!;
    if (heard.has(l)) again = Math.min(again, t - heard.get(l)!);
    heard.set(l, t);
  }
  check(heard.size === all.length && again >= 600, `a handcart hit over and over for ${(6000 / 60).toFixed(0)} minutes: all ${heard.size} lines come up, none again within ${(again / 60).toFixed(0)} minutes`);
}

// --- How much is said --------------------------------------------------------------------------------------------
const graph = new RoadGraph(JSON.parse(readFileSync(new URL('../public/maps/delhi/world.json', import.meta.url), 'utf8')));
const sim = new Proxy({}, { get: () => () => 0 });
/** Lines a minute: over all the drives together, and on any one (before this was looked after it was 6 and 8). */
const MOST = 3, MOST_ONE = 4.5;

/** How long a line takes to say: its clip's (40 kb/s), or about what it would be. */
const seconds = (line: string) => {
  const f = new URL(`../public/voices/f/${VOICE_CLIPS[line]}.mp3`, import.meta.url);
  return VOICE_CLIPS[line] && existsSync(f) ? statSync(f).size / 5000 : 0.5 + line.length * 0.05;
};
interface Drive { lines: { t: number; ev: string; line: string; s: number }[]; perMin: number; share: number; km: number; asked: number }
/** `minutes` along the roads between the places at `kmh` (0: parked at the first), with a driver who sees only what is right in front of him. */
function drive(places: [number, number][], kmh: number, minutes: number, level: 'clean' | 'dilli' | 'gaali', kerb = false): Drive {
  const barks = new Barks(), lines: Drive['lines'] = [];
  barks.level = level;
  barks.online = false;
  const me = { x: 0, z: 0, yaw: 0, v: 0 };
  let t = 0, asked = 0;
  const say = (ev: string, who: string, x: number, z: number, r: number) => {
    if (Math.hypot(x - me.x, z - me.z) > r) return;
    asked++;
    shown = '';
    barks.say(ev as never, who, false, x, z);
    if (!shown) return;
    const line = shown.replace(/^<b>.*?<\/b> /, '');
    lines.push({ t, ev, line, s: seconds(line) });
  };
  barks.clipPlayer = async () => 0;
  const crowd: InstanceType<typeof Crowd> = new Crowd(graph, { bark: (ev: string, x: number, z: number, who?: string) => say(ev, who ?? (ev === 'thelaHit' ? 'thela' : 'ped'), x, z, 35), hit() {}, carImpulse() {} } as never);
  const traffic = new Traffic(graph, sim as never, { honk() {}, bark: (ev: string, k: string, x: number, z: number) => say(ev, k, x, z, 45), nearMiss() {}, thelaChase: (x: number, z: number) => crowd.spawnChaser(x, z), carImpulse() {}, crash() {} } as never);
  traffic.onRoadRage = (s) => crowd.startFight(s, 'roadrage');
  crowd.vehicles = () => traffic.agents;
  const cam = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 2200);
  const way: [number, number][] = [];
  for (let i = 0; i < places.length; i++) {
    const [ax, az] = places[i], [bx, bz] = places[(i + 1) % places.length], r = graph.route(ax, az, bx, bz) ?? [];
    // (On the left of the road.)
    for (let k = 0; k + 3 < r.length; k += 2) {
      const dx = r[k + 2] - r[k], dz = r[k + 3] - r[k + 1], l = Math.hypot(dx, dz) || 1, w = (graph.nearest(r[k], r[k + 1], 20)?.edge.halfW ?? 3) * 0.45;
      way.push([r[k] + (dz / l) * w, r[k + 1] - (dx / l) * w]);
    }
  }
  let at = 0, stuck = 0, far = 0;
  [me.x, me.z] = way[0];
  const near = kerb ? graph.nearest(me.x, me.z, 60) : null;
  if (near) {
    const p = graph.sample(near.edge, near.s, { x: 0, y: 0, z: 0, dx: 0, dz: 0 }), lat = near.edge.halfW - 1;
    Object.assign(me, { x: p.x + p.dz * lat, z: p.z - p.dx * lat, yaw: Math.atan2(p.dx, p.dz) });
  }
  for (let f = 0; f < (minutes * 60) / dt; f++) {
    t = f * dt;
    if (kmh) {
      while (Math.hypot(way[at][0] - me.x, way[at][1] - me.z) < 9) at = (at + 1) % way.length;
      const [wx, wz] = way[at], want = Math.atan2(wx - me.x, wz - me.z);
      let turn = want - me.yaw;
      turn = Math.atan2(Math.sin(turn), Math.cos(turn));
      me.yaw += Math.max(-2.4 * dt, Math.min(2.4 * dt, turn * 5 * dt));
      let v = (kmh / 3.6) * (Math.abs(turn) > 0.5 ? 0.35 : 1);
      const sx = Math.sin(me.yaw), cz = Math.cos(me.yaw);
      for (const a of [...traffic.agents, ...crowd.peds]) {
        const dx = a.x - me.x, dz = a.z - me.z, ahead = dx * sx + dz * cz, side = Math.abs(dx * cz - dz * sx);
        if (ahead > 0 && ahead < 4 + me.v * 0.8 && side < 1.5) v = Math.min(v, Math.max(0, (ahead - 5) * 0.8));
      }
      me.v += Math.max(-7 * dt, Math.min(3 * dt, v - me.v));
      stuck = me.v < 0.5 ? stuck + dt : 0;
      // He leans on the horn when held up, and in the end squeezes past.
      if (stuck > 3 && Math.floor(stuck / 5) !== Math.floor((stuck - dt) / 5)) traffic.playerHonk(me.x, me.z, sx, cz), crowd.honk(me.x, me.z);
      if (stuck > 9) (me.x = way[(at + 2) % way.length][0]), (me.z = way[(at + 2) % way.length][1]), (at = (at + 3) % way.length), (stuck = 0);
      me.x += sx * me.v * dt;
      me.z += cz * me.v * dt;
      far += me.v * dt;
    }
    const sx = Math.sin(me.yaw), cz = Math.cos(me.yaw), body = { vx: sx * me.v, vz: cz * me.v, hw: 0.85, hl: 2, mass: 1100, push: 0 };
    traffic.player = crowd.player = body as never;
    cam.position.set(me.x - sx * 6, 2.4, me.z - cz * 6);
    cam.lookAt(me.x, 1, me.z);
    cam.updateMatrixWorld();
    traffic.setView(cam);
    traffic.update(dt, me.x, me.z, me.yaw, me.v, 18, 'clear');
    crowd.update(dt, me.x, me.z, me.yaw, me.v, 18, 'clear');
    (barks.update as (dt: number, x: number, z: number) => void)(dt, me.x, me.z);
  }
  // The time somebody can be heard: lines over each other count once.
  let on = 0, end = 0;
  for (const l of lines) {
    on += Math.max(0, l.t + l.s - Math.max(end, l.t));
    end = Math.max(end, l.t + l.s);
  }
  return { lines, perMin: lines.length / minutes, share: on / (minutes * 60), km: far / 1000, asked };
}
let lines = 0, driven = 0;
const CP: [number, number][] = [[-3667.84, 3539.11], [-4645.51, 1443.92], [-4542.49, 58.12]], CHOWK: [number, number][] = [[-5224.75, 6218.66], [-5325.83, 5699.15], [-3667.84, 3539.11]];
for (const [name, places, kmh, minutes, kerb] of [['driving, Connaught Place to Khan Market', CP, 42, 4], ['driving, the old city', CHOWK, 32, 4], ['driving fast', CP, 75, 3], ['held up in the old city', CHOWK, 0, 2], ['parked at the kerb there', CHOWK, 0, 3, true], ['parked at the kerb, Connaught Place', CP, 0, 3, true]] as const) {
  const r = drive(places as never, kmh, minutes, 'gaali', kerb), by: Record<string, number> = {};
  for (const l of r.lines) by[l.ev] = (by[l.ev] ?? 0) + 1;
  console.log(`  ${name}: ${r.perMin.toFixed(1)} lines a minute (${r.asked} moments), a voice ${(r.share * 100).toFixed(0)}% of the time, ${r.km.toFixed(1)} km ${JSON.stringify(by)}`);
  if (kmh) (lines += r.lines.length), (driven += minutes);
  check(r.perMin <= MOST_ONE, `  not more than ${MOST_ONE}`);
  if (list) for (const l of r.lines) console.log(`    ${l.t.toFixed(0).padStart(4)} s ${l.ev.padEnd(12)} ${l.line}`);
}
check(lines / driven <= MOST && lines > driven * 0.5, `${(lines / driven).toFixed(1)} lines a minute at the wheel (at most ${MOST})`);
console.log(failed ? `\n${failed} failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
