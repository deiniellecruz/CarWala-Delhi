/** Small numbers for the network, little endian: shared by free roam (below) and the circuit races (src/race/link/wire.ts). */

/** A whole number in range; anything that isn't a number becomes 0. */
export const int = (v: number, a: number, b: number) => (v === v ? Math.round(v < a ? a : v > b ? b : v) : 0);
export const setI24 = (d: DataView, o: number, v: number) => {
  d.setUint16(o, v & 0xffff, true);
  d.setInt8(o + 2, v >> 16);
};
export const getI24 = (d: DataView, o: number) => d.getUint16(o, true) | (d.getInt8(o + 2) << 16);

export interface Turn { qx: number; qy: number; qz: number; qw: number }
const Q = new Float64Array(4);
/** The three smaller parts of a unit quaternion in 12 bits each, and which one is missing: 5 bytes, a fiftieth of a degree. */
export function putTurn(d: DataView, o: number, x: number, y: number, z: number, w: number): void {
  const n = Math.hypot(x, y, z, w);
  if (!(n > 1e-6)) return putTurn(d, o, 0, 0, 0, 1);
  Q[0] = x / n; Q[1] = y / n; Q[2] = z / n; Q[3] = w / n;
  let big = 0;
  for (let i = 1; i < 4; i++) if (Math.abs(Q[i]) > Math.abs(Q[big])) big = i;
  const sign = Q[big] < 0 ? -1 : 1;
  let lo = big, at = 2, hi = 0;
  for (let i = 0; i < 4; i++) {
    if (i === big) continue;
    const v = int(Q[i] * sign * Math.SQRT2 * 2047, -2047, 2047) + 2048;
    if (at < 26) lo += v * 2 ** at;
    else hi = v;
    at += 12;
  }
  // 26 bits and the low 6 of the last part in the first word, its upper 6 in the byte after.
  lo += (hi & 63) * 2 ** 26;
  d.setUint32(o, lo >>> 0, true);
  d.setUint8(o + 4, hi >> 6);
}
export function getTurn(d: DataView, o: number, f: Turn) {
  const lo = d.getUint32(o, true), big = lo & 3;
  const a = (((lo >>> 2) & 4095) - 2048) / 2047 / Math.SQRT2, b = (((lo >>> 14) & 4095) - 2048) / 2047 / Math.SQRT2;
  const c = (((lo >>> 26) | (d.getUint8(o + 4) << 6)) - 2048) / 2047 / Math.SQRT2;
  const m = Math.sqrt(Math.max(0, 1 - a * a - b * b - c * c));
  f.qx = big === 0 ? m : a;
  f.qy = big === 0 ? a : big === 1 ? m : b;
  f.qz = big < 2 ? b : big === 2 ? m : c;
  f.qw = big === 3 ? m : c;
}

/** Free roam's states: `0x91, count u8`, then for each car id u32, x i24, y i16, z i24 (1/128, 1/64, 1/128 m), turn 5 bytes, speed i16 (cm/s), its sender's clock u32 (ms). */
export const STATES = 0x91;
const CAR = 23, turn: Turn = { qx: 0, qy: 0, qz: 0, qw: 1 };
/** Hands each car over in the form of the text message: `[id, x, y, z, qx, qy, qz, qw, speed, sentAt]` (the same array every time). */
const line = new Array<number>(10).fill(0);
export function readStates(d: DataView, each: (s: number[]) => void) {
  if (d.byteLength < 2 || d.getUint8(0) !== STATES) return;
  for (let n = Math.min(d.getUint8(1), Math.floor((d.byteLength - 2) / CAR)), o = 2; n > 0; n--, o += CAR) {
    getTurn(d, o + 12, turn);
    line[0] = d.getUint32(o, true);
    line[1] = getI24(d, o + 4) / 128;
    line[2] = d.getInt16(o + 7, true) / 64;
    line[3] = getI24(d, o + 9) / 128;
    line[4] = turn.qx; line[5] = turn.qy; line[6] = turn.qz; line[7] = turn.qw;
    line[8] = d.getInt16(o + 17, true) / 100;
    line[9] = d.getUint32(o + 19, true);
    each(line);
  }
}
