/**
 * The race room, alone or online: who is in it, the settings, the clock, everyone's cars, the order and the results.
 * RaceSession and the lobby only know `RaceLink`, so the same code runs with and without a server.
 */
import type { Net } from '../../net/Net';
import type { RaceSettings } from '../types.ts';
import { LocalLink } from './local.ts';
import { OnlineLink } from './online.ts';
import type { RaceLink } from './types.ts';

export type { CarFrame, LinkEvent, Progress, RaceLink, Seen, Vec3 } from './types.ts';
export { FX, newFrame } from './types.ts';
export { allowed as vehicleAllowed, FINISH_WAIT, NO_STOP, POINTS } from './entry.ts';

/** Which online room: a code from a friend, a new private one, or any public one with a place left. */
export type RoomTarget = { code: string } | { create: Partial<RaceSettings> | true } | { quick: true };

/** `car`, `paint`: what to start with in the lobby. */
export const localLink = (me: { name: string; car?: string; paint?: number }, settings?: Partial<RaceSettings>): RaceLink => new LocalLink(me, settings);

/** Joins a room; throws an Error with a message for the player when that isn't possible. Leaves the free-roam room, if in one. */
export async function onlineLink(net: Net, target: RoomTarget, look?: { car?: string; paint?: number }): Promise<RaceLink> {
  if (!net.account) throw new Error('Choose a driver name first.');
  const code = 'code' in target ? normal(target.code) : 'create' in target ? await net.newCircuit(target.create === true ? {} : target.create) : null;
  if (code !== null && code.length !== 5) throw new Error('A room code has 5 letters and digits.');
  net.disconnect();
  const link = await new OnlineLink({ url: net.socketUrl(), code, invite: (c) => net.inviteLink(c), look }).open();
  // For a reload in the middle of a race (Net.start looks here).
  sessionStorage.setItem('carwala.circuit', link.code!);
  link.on((what) => what === 'closed' && sessionStorage.removeItem('carwala.circuit'));
  return link;
}
const normal = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
