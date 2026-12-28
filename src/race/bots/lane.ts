import type { PitPoint, Track } from '../../circuit/Track';

/** Metres before and after its box in which a car swings out of the lane and back into it. */
const IN = 17, OUT = 15;

/** The way through the pit lane: where to drive, and how fast. */
export class Lane {
  /** Where the lane leaves the track, metres from the centre line there, and where it comes back. */
  readonly inD: number;
  readonly outD: number;
  readonly boxD: number;
  private v: Float32Array;
  private p: PitPoint = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };

  constructor(readonly track: Track) {
    const pit = track.pit, a = pit.at(1), b = pit.at(pit.length - 1);
    this.inD = track.locate(a.x, a.z, pit.enter).d;
    this.outD = track.locate(b.x, b.z, pit.exit).d;
    const box = pit.box(0), q = pit.at(box.u);
    this.boxD = (box.x - q.x) * q.dz - (box.z - q.z) * q.dx;
    // Half-way fast round the lane's own bends, then down to the limit at the line.
    const n = Math.ceil(pit.length / 2) + 1, v = (this.v = new Float32Array(n));
    for (let i = 0; i < n; i++) {
      const u = i * 2, c = pit.at(u - 5), e = pit.at(u + 5), bend = Math.abs(Math.asin(Math.max(-1, Math.min(1, c.dx * e.dz - c.dz * e.dx)))) / 10;
      v[i] = u >= pit.limitFrom - 6 && u <= pit.limitTo + 1 ? pit.limit - 0.6 : Math.min(60, Math.sqrt(6.5 / Math.max(1e-4, bend)));
    }
    for (let i = n - 2; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[i + 1] ** 2 + 2 * 2 * 6));
  }

  speed(u: number) {
    const i = Math.max(0, Math.min(this.v.length - 1, Math.round(u / 2)));
    return this.v[i];
  }

  /** Off the middle of the lane at `u`, for a car whose box is at `box` (NaN: driving through). */
  off(u: number, box: number) {
    if (!(u > box - IN && u < box + OUT)) return 0;
    const t = u < box - 2 ? (u - box + IN) / (IN - 2) : u > box ? 1 - (u - box) / OUT : 1;
    return this.boxD * t * t * (3 - 2 * t);
  }

  /** The point to steer for. */
  aim(u: number, box: number): PitPoint {
    const p = this.track.pit.at(u, this.p), d = this.off(u, box);
    p.x += p.dz * d;
    p.z -= p.dx * d;
    return p;
  }
}
