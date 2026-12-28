import type { RaceSettings, TrackWeather, TyreKind } from '../types';
import { TYRES } from '../types';
import { weatherAt } from '../weather';
import { TYRE_SPEC, tyreLaps, tyrePace } from '../tyreModel';
import { ENTRY } from '../link/entry';

/** What the lobby and the pit panel say about tyres and the sky: the same numbers the physics uses, put into words. */

/** About how long a lap takes in this vehicle (s): F1 1:27, a hatch 2:30, an auto-rickshaw 6 minutes. */
export function lapGuess(car: string) {
  const v = ENTRY[car]?.[1] ?? 7;
  return v >= 10 ? 90 : v >= 7 ? 135 - (v - 7) * 7 : v >= 2 ? 185 - (v - 2) * 10 : 300 - v * 80;
}

export interface SkyStep { lap: number; w: TrackWeather }

/** The race's weather at the start of each lap (at most 21 looks), from the race's own seed: what is shown is what comes. */
export function raceSky(seed: number, s: RaceSettings, car: string): SkyStep[] {
  const out: SkyStep[] = [], lap = lapGuess(car);
  for (let i = 0; i <= s.laps; i++) out.push({ lap: i, w: { ...weatherAt(seed, s.weather, s.hour, i * lap) } });
  return out;
}

/** One line for the footer: how it starts and what changes. */
export function skyLine(sky: SkyStep[]) {
  const wet = (x: SkyStep) => x.w.rain > 0.06, now = sky[0], turn = sky.find((x) => wet(x) !== wet(now));
  const start = wet(now) ? (now.w.rain > 0.45 ? 'Heavy rain at the start' : 'Light rain at the start') : now.w.water > 0.3 ? 'Wet track at the start' : 'Dry at the start';
  if (!turn) return wet(now) ? `${start}, no let-up expected` : `${start}, no rain expected`;
  return `${start}, ${wet(now) ? 'drying' : 'rain likely'} from lap ${Math.max(1, turn.lap)}`;
}

export interface TyreAdvice {
  kind: TyreKind;
  /** Laps until its grip falls off. */
  laps: number;
  /** Will it reach the flag? */
  lasts: boolean;
  /** Pace on a dry track: "Fastest", "+1.4 s a lap". */
  pace: string;
  /** When to use it. */
  use: string;
  /** The one to start this race on. */
  best: boolean;
  /** Slow or dangerous in what is coming. */
  wrong: string | null;
}

const USE: Record<TyreKind, string> = {
  soft: 'Dry track, most grip',
  medium: 'Dry track, lasts longer',
  hard: 'Dry track, long runs',
  inter: 'Damp track or light rain',
  wet: 'Heavy rain, standing water',
};

/** What to fit for `lapsLeft` laps from `water` mm on the track: the quickest that gets there, or the quickest for a run up to a stop. */
export function pickTyre(s: RaceSettings, water: number, lapsLeft: number, length: number, not?: TyreKind): TyreKind {
  // (Where one tyre stops being the better one is the tyre model's to say.)
  if (water > TYRE_SPEC.inter.flood) return 'wet';
  if (water > TYRE_SPEC.soft.flood) return 'inter';
  const dry = (['soft', 'medium', 'hard'] as const).filter((k) => k !== not);
  // One stop at most is assumed from five laps up: half the distance will do for the first set.
  const need = lapsLeft > 4 && s.wear !== 'off' ? lapsLeft * 0.5 : lapsLeft;
  return dry.find((k) => tyreLaps(k, s, length) >= need) ?? dry[dry.length - 1];
}

export function advice(s: RaceSettings, sky: SkyStep[], length: number, lapsLeft = s.laps): TyreAdvice[] {
  const water = sky[0].w.water, best = pickTyre(s, water, lapsLeft, length);
  return TYRES.map((kind) => {
    const laps = s.wear === 'off' ? Infinity : tyreLaps(kind, s, length), rain = kind === 'inter' || kind === 'wet';
    const wrong = !rain && water > TYRE_SPEC.soft.flood ? 'Slides on a wet track' : rain && sky.every((x) => x.w.water < TYRE_SPEC.soft.flood) ? 'Overheats on a dry track' : kind === 'inter' && water > TYRE_SPEC.inter.flood ? 'Too much water for it' : null;
    return { kind, laps, lasts: laps >= lapsLeft, pace: rain ? 'For rain' : tyrePace(kind) < 0.05 ? 'Fastest' : `+${tyrePace(kind).toFixed(1)} s a lap`, use: USE[kind], best: kind === best, wrong };
  });
}

export const lastsText = (a: { laps: number; lasts: boolean; wrong?: string | null }, total: number) =>
  a.wrong ? '' : !Number.isFinite(a.laps) ? 'No wear in this race' : a.lasts ? (total === 1 ? 'Lasts the lap' : `Lasts all ${total} laps`) : `About ${Math.max(1, Math.round(a.laps))} lap${Math.round(a.laps) <= 1 ? '' : 's'}`;
