/**
 * The places worth a trip that the dice on the big map picks from, each with what to do there. To add one,
 * give the name of a fast-travel spot or of a place on the map (scripts/bigmap-check.ts tells you if there is none).
 */
export const LUCKY: readonly { name: string; why: string }[] = [
  { name: 'Red Fort, Lahori Gate', why: 'The great red walls, end to end' },
  { name: 'Chandni Chowk', why: 'Rickshaws, carts and no room at all' },
  { name: 'Jama Masjid', why: 'The big mosque and the lanes around it' },
  { name: 'Salimgarh Fort', why: 'The old fort by the river' },
  { name: 'Old Delhi Railway Station', why: 'Trains, coolies and honking autos' },
  { name: 'Yamuna Ghat', why: 'Straight down the bank and into the river' },
  { name: 'Raj Ghat Bank', why: 'Open bank: skim the car across the Yamuna' },
  { name: 'India Gate', why: 'Laps around the arch' },
  { name: 'Connaught Place', why: 'White columns and a perfect circle to drift' },
  { name: 'Jantar Mantar', why: 'Giant stone instruments' },
  { name: 'Agrasen ki Baoli', why: 'The old stepwell' },
  { name: 'National War Memorial', why: 'Wide roads and a grand view' },
  { name: "Humayun's Tomb", why: 'The tomb the Taj learnt from' },
  { name: 'Lodhi Garden', why: 'Tombs, lawns and morning walkers' },
  { name: 'Nizamuddin Dargah', why: 'Lanes hardly wider than the car' },
  { name: 'JLN Stadium', why: 'A fast loop around the stadium' },
  { name: 'Barapullah Flyover', why: 'High up, long and empty: floor it' },
  { name: 'AIIMS Flyover', why: 'The cloverleaf' },
  { name: 'Hauz Khas Village', why: 'Ruins above a lake you can drive into' },
  { name: 'Deer Park', why: 'Green all round, and the lake next door' },
  { name: 'Dhaula Kuan', why: 'Flyovers over flyovers' },
  { name: 'NH-48 Expressway', why: 'The longest straight in town' },
  { name: 'Terminal 3', why: 'Planes low over the road' },
  { name: 'Runway Speed Run', why: 'A runway to yourself: how fast does it go?' },
  { name: 'Vasant Kunj Malls', why: 'Shiny malls and speeding SUVs' },
  { name: 'Shanti Path', why: 'Embassies and the widest lawns in Delhi' },
];

/** Every this many rolls or so it is a stunt ramp instead. */
const RAMPS = 5;
/** It doesn't come back to the last few, nor to one this near (m). */
const MEMORY = 10, NEAR = 700;

/** A place from `of` (or 'ramp') that wasn't rolled lately and isn't where the player is already. */
export class LuckyDip {
  private lately: string[] = [];

  pick<T extends { name: string; x: number; z: number }>(of: readonly T[], from: { x: number; z: number }, ramps: boolean, rnd: () => number = Math.random): T | 'ramp' | null {
    if (ramps && rnd() < 1 / RAMPS) return 'ramp';
    const far = of.filter((p) => Math.hypot(p.x - from.x, p.z - from.z) > NEAR);
    const fresh = far.filter((p) => !this.lately.includes(p.name)), from2 = fresh.length ? fresh : far;
    const p = from2[Math.floor(rnd() * from2.length)] ?? null;
    if (p) this.lately = [p.name, ...this.lately].slice(0, MEMORY);
    return p;
  }
}
