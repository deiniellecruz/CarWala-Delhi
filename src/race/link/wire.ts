/**
 * The binary messages of a race room (little endian). A car is 25 bytes on the way up and 26 on the way down
 * (3 more when its damage or tyre is told), against about 95 as JSON text. The server's half is
 * crates/carwala-server/src/wire.rs: it passes the 24 bytes of a pose on as they came.
 *
 *   car    head u8 (slot, +16 with extras, +32 jumped), [age u8, 2 ms steps: only down], pose 24, [extras 3]
 *   pose   x i24, y i16, z i24 (1/512, 1/256, 1/512 m from ORIGIN), turn 5 bytes, velocity 3 x i16 (1/256 m/s),
 *          yaw rate i8 (1/32 rad/s), steer i8, throttle + brake 4 bits each, rpm u8 (x80), fx u8
 *   extras wheels u8, lost + tyre << 12 u16
 *
 *   up:   1 state (round u8, newest frame seen u16, time u32 ms, count u8, cars), 2 progress (round, count, reports of
 *         17), 3 hit (from u8, to u8, impulse and point 3 x f32, time of the first contact u32 ms, ms to the last u16), 4 ping (our clock f64), 5 watch (slot u8, 255 none)
 *   down: 0x81 frame (number u16, time u32 ms, count u8, cars), 0x82 standings (count, lines of 25), 0x83 hit,
 *         0x84 pong (our clock f64, the server's f64)
 *
 * Cars are named by their slot, their place on the grid. `round` counts the room's races: leftovers of the last one are dropped.
 */
import { TYRES, type Standing, type TyreKind } from '../types.ts';
import { getI24, getTurn, int, putTurn, setI24 } from '../../net/pack.ts';
import type { CarFrame, Progress, Vec3 } from './types.ts';

/** Bump it when the messages change: the server then asks for a reload instead of misreading them. */
export const PROTOCOL = 2;
export const UP = { state: 1, progress: 2, hit: 3, ping: 4, watch: 5 } as const;
export const DOWN = { frame: 0x81, standings: 0x82, hit: 0x83, pong: 0x84 } as const;
/** Middle of the circuit's venue in the world. */
export const ORIGIN = { x: 0, z: 11000 } as const;
export const POSE = 24;
const EXTRAS = 16, JUMPED = 32;

/** Writes a car (no age) at `o`; returns where the next one goes. */
export function putCar(d: DataView, o: number, slot: number, f: CarFrame, yawRate: number, extras: boolean, jumped: boolean): number {
  d.setUint8(o, slot | (extras ? EXTRAS : 0) | (jumped ? JUMPED : 0));
  setI24(d, o + 1, int((f.x - ORIGIN.x) * 512, -8388607, 8388607));
  d.setInt16(o + 4, int(f.y * 256, -32767, 32767), true);
  setI24(d, o + 6, int((f.z - ORIGIN.z) * 512, -8388607, 8388607));
  putTurn(d, o + 9, f.qx, f.qy, f.qz, f.qw);
  d.setInt16(o + 14, int(f.vx * 256, -32767, 32767), true);
  d.setInt16(o + 16, int(f.vy * 256, -32767, 32767), true);
  d.setInt16(o + 18, int(f.vz * 256, -32767, 32767), true);
  d.setInt8(o + 20, int(yawRate * 32, -127, 127));
  d.setInt8(o + 21, int(f.steer * 127, -127, 127));
  d.setUint8(o + 22, int(f.throttle * 15, 0, 15) | (int(f.brake * 15, 0, 15) << 4));
  d.setUint8(o + 23, int(f.rpm / 80, 0, 255));
  d.setUint8(o + 24, f.fx & 255);
  if (!extras) return o + 25;
  // (Free.)
  d.setUint8(o + 25, 0);
  d.setUint16(o + 26, (f.lost & 0xfff) | ((f.tyre & 7) << 12), true);
  return o + 28;
}

/** What getCar found besides the frame. */
export const got = { slot: 0, age: 0, yawRate: 0, extras: false, jumped: false };
/** Reads a car of a server frame into `f` (its `wheels`, `lost` and `tyre` stay unless extras came); returns where the next one starts. */
export function getCar(d: DataView, o: number, f: CarFrame): number {
  const head = d.getUint8(o);
  got.slot = head & 15;
  got.extras = (head & EXTRAS) !== 0;
  got.jumped = (head & JUMPED) !== 0;
  got.age = d.getUint8(o + 1) * 2;
  o++;
  f.x = getI24(d, o + 1) / 512 + ORIGIN.x;
  f.y = d.getInt16(o + 4, true) / 256;
  f.z = getI24(d, o + 6) / 512 + ORIGIN.z;
  getTurn(d, o + 9, f);
  f.vx = d.getInt16(o + 14, true) / 256;
  f.vy = d.getInt16(o + 16, true) / 256;
  f.vz = d.getInt16(o + 18, true) / 256;
  got.yawRate = d.getInt8(o + 20) / 32;
  f.steer = d.getInt8(o + 21) / 127;
  const pedals = d.getUint8(o + 22);
  f.throttle = (pedals & 15) / 15;
  f.brake = (pedals >> 4) / 15;
  f.rpm = d.getUint8(o + 23) * 80;
  f.fx = d.getUint8(o + 24);
  if (!got.extras) return o + 25;
  const e = d.getUint16(o + 26, true);
  f.lost = e & 0xfff;
  f.tyre = e >> 12;
  return o + 28;
}

export const PROGRESS = 17;
/** `t`: race time of the report in s. */
export function putProgress(d: DataView, o: number, slot: number, p: Progress, t: number): number {
  d.setUint8(o, slot);
  d.setUint8(o + 1, int(p.lap, 0, 255));
  d.setUint16(o + 2, int(p.s * 10, 0, 65535), true);
  d.setUint8(o + 4, Math.max(0, TYRES.indexOf(p.tyre)) | (p.pit ? 8 : 0) | (p.state === 'out' ? 16 : 0) | (p.stops !== undefined ? 32 : 0) | (p.lapTime !== undefined ? 64 : 0));
  d.setUint8(o + 5, int(p.stops ?? 0, 0, 255));
  d.setUint16(o + 6, int(p.penalty * 10, 0, 65535), true);
  d.setInt32(o + 8, int(t * 1000, -2147483647, 2147483647), true);
  d.setUint32(o + 12, int((p.lapTime ?? 0) * 1000, 0, 4294967295), true);
  d.setUint8(o + 16, 0);
  return o + PROGRESS;
}

const STATES = ['racing', 'finished', 'out'] as const;
export const STANDING = 25;
/** Reads one line of the server's standings into `s` (all but `id`); returns the slot. */
export function getStanding(d: DataView, o: number, s: Standing): number {
  s.lap = d.getUint8(o + 1);
  s.s = d.getUint16(o + 2, true) / 10;
  const gap = d.getInt32(o + 4, true);
  // Laps down are whole numbers from -1; times are never negative.
  s.gap = gap < 0 ? gap : gap / 1000;
  s.last = d.getUint32(o + 8, true) / 1000;
  s.best = d.getUint32(o + 12, true) / 1000;
  const bits = d.getUint8(o + 16);
  s.tyre = (TYRES[bits & 7] ?? 'soft') as TyreKind;
  s.inPit = (bits & 8) !== 0;
  s.state = STATES[(bits >> 4) & 3] ?? 'out';
  s.tyreAge = d.getUint8(o + 17);
  s.stops = d.getUint8(o + 18);
  s.penalty = d.getUint16(o + 19, true) / 10;
  s.time = d.getUint32(o + 21, true) / 1000;
  return d.getUint8(o);
}

export function putHit(from: number, to: number, impulse: Vec3, point: Vec3, t: number, span: number): ArrayBuffer {
  const b = new ArrayBuffer(33), d = new DataView(b);
  d.setUint8(0, UP.hit);
  d.setUint8(1, from);
  d.setUint8(2, to);
  for (let i = 0; i < 3; i++) {
    d.setFloat32(3 + i * 4, impulse[i], true);
    d.setFloat32(15 + i * 4, point[i], true);
  }
  d.setUint32(27, Math.round(t) >>> 0, true);
  d.setUint16(31, int(span, 0, 65535), true);
  return b;
}
