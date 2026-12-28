import { BOTS, BOT_ID } from '../link/entry';

export const isBot = (id: number) => id >= BOT_ID;

/**
 * How each driver goes about it: the same people every race, so you get to know them. Factors round 1.
 * `pace`: how much of the grip they use; `brake`: how late they brake; `room`: how much space they leave
 * (metres on top of the cars); `defend`: how much they cover the inside, 0..1; `slips`: mistakes; `care`:
 * what they do to their tyres (below 1 they last longer); `wet`: pace lost or won on a wet track.
 */
export interface Manner {
  pace: number;
  brake: number;
  room: number;
  defend: number;
  slips: number;
  care: number;
  wet: number;
}
const m = (pace: number, brake: number, room: number, defend: number, slips: number, care: number, wet: number): Manner => ({ pace, brake, room, defend, slips, care, wet });
const PEOPLE: Record<string, Manner> = {
  Bunty: m(1.01, 1.06, 0.35, 0.3, 2, 1.25, 0.97),
  Pinky: m(1.01, 1, 0.7, 0.35, 0.5, 0.88, 1.02),
  Chintu: m(1.004, 1.07, 0.3, 0.4, 2.4, 1.2, 0.96),
  Sukhi: m(0.996, 0.99, 0.45, 0.95, 0.8, 1, 1),
  Lovely: m(0.992, 0.97, 0.7, 0.3, 0.5, 0.86, 1.03),
  Monty: m(1.006, 1, 0.55, 0.5, 0.7, 0.96, 1.01),
  Tinku: m(0.998, 1.04, 0.4, 0.5, 1.8, 1.15, 0.98),
  Babli: m(1, 1.02, 0.4, 0.9, 1.1, 1.08, 0.99),
  Jaggi: m(0.986, 0.98, 0.7, 0.25, 0.9, 0.94, 1.04),
  Rinku: m(0.982, 0.97, 0.6, 0.7, 0.8, 0.95, 1),
};
/** The driver behind a bot's id. */
export const mannerOf = (id: number) => PEOPLE[BOTS[(id - BOT_ID) % BOTS.length]?.[0]] ?? PEOPLE.Monty;

/** Small seeded random numbers, 0..1 (mulberry32): the same race for everyone who has the seed. */
export function seeded(a: number) {
  a >>>= 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
