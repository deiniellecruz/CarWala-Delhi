import { DEFAULT_SETTINGS, MAX_RACERS, TYRES, type RaceSettings, type Racer, type TyreKind } from '../types.ts';

/** Who may enter what, and who fills the grid. The server keeps the same lists (crates/carwala-server/src/entry.rs); race-net-check compares the two. */

export type VehicleClass = 'f1' | 'car' | 'bike' | 'heavy';
/** Every vehicle: its class, and roughly how fast it is round a circuit (0..10), to give a driver bots worth racing. */
export const ENTRY: Record<string, readonly [VehicleClass, number]> = {
  chhotu: ['car', 2], tuktuk: ['bike', 0], bullet: ['bike', 1], dabba: ['car', 1], wagonr: ['car', 2], dzire: ['car', 3], bijli: ['car', 4], ertiga: ['car', 3],
  badshah: ['car', 4], nexon: ['car', 4], creta: ['car', 5], shera: ['car', 4], thar: ['car', 3], fortuner: ['car', 5], toofan: ['car', 7], kitsune: ['car', 7],
  aandhi: ['car', 8], raftaar: ['car', 9], armado: ['heavy', 3], beast: ['heavy', 4], f1: ['f1', 10], arjun: ['heavy', 2],
};
/** Their weights, kg, as the game's physics has them (src/cars/catalog.ts; race-net-check compares): how hard a crash can be depends on them. */
export const WEIGHT: Record<string, number> = {
  chhotu: 820, tuktuk: 460, bullet: 270, dabba: 860, wagonr: 850, dzire: 960, bijli: 1350, ertiga: 1180, badshah: 1250, nexon: 1280, creta: 1330,
  shera: 1900, thar: 1750, fortuner: 2100, toofan: 1250, kitsune: 1180, aandhi: 1700, raftaar: 1420, armado: 2500, beast: 2500, f1: 800, arjun: 2500,
};

export const BOT_ID = 1_000_000;
/** Bots keep the same name, colour and number for as long as the room lasts. */
export const BOTS: readonly (readonly [string, number, number])[] = [
  ['Bunty', 0xd62f2f, 7], ['Pinky', 0xe85fa0, 22], ['Chintu', 0x1f5fd0, 11], ['Sukhi', 0xf08a1c, 33], ['Lovely', 0x18a558, 44],
  ['Monty', 0x20232a, 13], ['Tinku', 0xf2c230, 5], ['Babli', 0x7a3fc4, 27], ['Jaggi', 0xe9ecef, 88], ['Rinku', 0x12a5b5, 63],
];

export const TRACK_LENGTH: Record<RaceSettings['track'], number> = { buddh: 5127 };
export const POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1] as const;
/** Seconds: camera sweep before the first light, the longest wait for slow loaders, what the rest have after the winner, and the fine for skipping a compulsory stop. */
export const SWEEP = 6, LOAD_WAIT = 20, FINISH_WAIT = 60, NO_STOP = 30;

export const allowed = (car: string, s: RaceSettings, hostCar: string) => {
  const c = ENTRY[car]?.[0];
  if (!c) return false;
  return s.vehicles === 'any' ? true : s.vehicles === 'cars' ? c === 'car' || c === 'heavy' : s.vehicles === 'f1' ? c === 'f1' : s.vehicles === 'bikes' ? c === 'bike' : car === hostCar;
};
export const fallbackCar = (s: RaceSettings, hostCar: string) => (s.vehicles === 'f1' ? 'f1' : s.vehicles === 'bikes' ? 'bullet' : s.vehicles === 'same' ? hostCar : 'raftaar');

/** Settings that make sense, whatever came in. */
export function cleanSettings(now: RaceSettings, p: Partial<RaceSettings>): RaceSettings {
  const one = <T,>(v: T | undefined, of: readonly T[], old: T) => (v !== undefined && of.includes(v) ? v : old);
  const s: RaceSettings = {
    track: 'buddh',
    laps: one(p.laps, [1, 3, 5, 10, 20], now.laps),
    contact: one(p.contact, ['crash', 'ghost'], now.contact),
    damage: one(p.damage, ['full', 'light', 'off'], now.damage),
    weather: one(p.weather, ['dry', 'changeable', 'rain', 'storm'], now.weather),
    hour: one(p.hour, [10, 16, 18.5, 21], now.hour),
    wear: one(p.wear, ['off', 'real', 'auto'], now.wear),
    mustStop: typeof p.mustStop === 'boolean' ? p.mustStop : now.mustStop,
    vehicles: one(p.vehicles, ['any', 'cars', 'f1', 'bikes', 'same'], now.vehicles),
    fill: Number.isInteger(p.fill) ? Math.min(MAX_RACERS, Math.max(0, p.fill!)) : now.fill,
    botSkill: one(p.botSkill, [0, 1, 2], now.botSkill),
    slipstream: typeof p.slipstream === 'boolean' ? p.slipstream : now.slipstream,
  };
  if (s.laps < 5) s.mustStop = false;
  return s;
}
export const settingsFrom = (p: Partial<RaceSettings>) => cleanSettings(DEFAULT_SETTINGS, p);

/** The tyre bot `i` starts on. */
export function botTyre(s: RaceSettings, i: number): TyreKind {
  if (s.weather === 'storm') return 'wet';
  if (s.weather === 'rain') return 'inter';
  return s.laps <= 3 ? 'soft' : TYRES[[0, 1, 1, 2][i % 4]];
}

/** Bots to fill the grid up to `settings.fill`, in vehicles near the host's pace. */
export function makeBots(s: RaceSettings, people: readonly Racer[], hostCar: string): Racer[] {
  const pace = ENTRY[hostCar]?.[1] ?? 9, cls = ENTRY[hostCar]?.[0] ?? 'car';
  const near = Object.keys(ENTRY).filter((c) => allowed(c, s, hostCar) && (s.vehicles === 'same' || (ENTRY[c][0] === cls && Math.abs(ENTRY[c][1] - pace) <= 1)));
  const taken = new Set(people.map((r) => r.number));
  return BOTS.slice(0, Math.max(0, Math.min(s.fill, MAX_RACERS) - people.length)).map(([name, paint, number], i) => {
    while (taken.has(number)) number = (number % 99) + 1;
    taken.add(number);
    return { id: BOT_ID + i, name, bot: true, car: near[i % near.length] ?? fallbackCar(s, hostCar), paint, number, tyre: botTyre(s, i), ready: true };
  });
}

/** Bends everyone's choice to the settings, and fills up with bots. Edits the bots the host has changed only where they no longer fit. */
export function lineUp(s: RaceSettings, racers: readonly Racer[], host: number): Racer[] {
  const people = racers.filter((r) => !r.bot), hostCar = people.find((r) => r.id === host)?.car ?? 'raftaar';
  for (const r of people) if (!allowed(r.car, s, hostCar)) r.car = fallbackCar(s, hostCar);
  return [...people, ...makeBots(s, people, people.find((r) => r.id === host)?.car ?? hostCar)];
}

/** The number asked for, or the next one free among people. */
export function freeNumber(want: number, id: number, racers: readonly Racer[]): number {
  let n = Math.min(99, Math.max(1, Math.round(want) || 1));
  const taken = new Set(racers.filter((r) => !r.bot && r.id !== id).map((r) => r.number));
  while (taken.has(n)) n = (n % 99) + 1;
  return n;
}
