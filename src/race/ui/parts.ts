import { h, hex } from '../../ui/dom';
import { CARS, type CarDef } from '../../cars/catalog';
import { ENTRY, allowed as mayEnter, type VehicleClass } from '../link/entry';
import type { RaceSettings, TyreKind } from '../types';
import { TYRE_COLOR } from '../types';

/** Small pieces several race screens share: tyre faces, lap times, vehicle groups, icons. */

export const TYRE_NAME: Record<TyreKind, string> = { soft: 'Soft', medium: 'Medium', hard: 'Hard', inter: 'Intermediate', wet: 'Wet' };
export const TYRE_SHORT: Record<TyreKind, string> = { soft: 'Soft', medium: 'Medium', hard: 'Hard', inter: 'Inter', wet: 'Wet' };

/** A tyre seen from the side with its compound's sidewall band (broken, as on the real ones) and its letter. */
export function tyreFace(kind: TyreKind) {
  const c = TYRE_COLOR[kind];
  const groove = kind === 'wet' || kind === 'inter' ? `<circle cx="20" cy="20" r="18.6" fill="none" stroke="#2c3036" stroke-width="1.6" stroke-dasharray="${kind === 'wet' ? '2.2 1.7' : '3.6 1.4'}"/>` : '';
  return `<svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="19.2" fill="#0c0d0f"/>${groove}`
    + `<circle cx="20" cy="20" r="14.6" fill="none" stroke="${c}" stroke-width="2.8" stroke-dasharray="37 8.87" stroke-dashoffset="-4.4"/>`
    + `<circle cx="20" cy="20" r="11.4" fill="#23262b"/><text x="20" y="25" text-anchor="middle" font-family="Barlow Condensed, sans-serif" font-weight="800" font-size="14.5" fill="#fff">${TYRE_SHORT[kind][0]}</text></svg>`;
}

/** 1:52.331; short: 52.331 under a minute. */
export function lapTime(t: number, digits = 3) {
  if (!Number.isFinite(t) || t <= 0) return '–';
  const ms = Math.round(t * 10 ** digits), unit = 10 ** digits, m = Math.floor(ms / (60 * unit)), s = (ms - m * 60 * unit) / unit;
  return m ? `${m}:${s.toFixed(digits).padStart(3 + digits, '0')}` : s.toFixed(digits);
}
/** 1:02:07 or 12:07.4 for a whole race. */
export function raceTime(t: number) {
  if (!Number.isFinite(t) || t <= 0) return '–';
  const tenths = Math.round(t * 1000), h1 = Math.floor(tenths / 3.6e6), m = Math.floor((tenths % 3.6e6) / 6e4), s = (tenths % 6e4) / 1000;
  return h1 ? `${h1}:${String(m).padStart(2, '0')}:${s.toFixed(0).padStart(2, '0')}` : `${m}:${s.toFixed(3).padStart(6, '0')}`;
}
export function gapText(gap: number, first: boolean) {
  if (first) return 'Leader';
  if (gap < 0) return `+${-gap} lap${gap === -1 ? '' : 's'}`;
  return `+${gap < 100 ? gap.toFixed(1) : Math.round(gap)}`;
}

export const GROUP_NAME: Record<VehicleClass, string> = { f1: 'F1', car: 'Cars', bike: 'Bikes & autos', heavy: 'Heavy' };
export const groupOf = (id: string): VehicleClass => ENTRY[id]?.[0] ?? 'car';
/** The vehicles a race lets in, quickest first: what one would race in. `host`: the host's, where everyone drives the same. */
export const allowed = (s: RaceSettings, host: string): CarDef[] => CARS.filter((c) => mayEnter(c.id, s, host)).sort((a, b) => (ENTRY[b.id]?.[1] ?? 0) - (ENTRY[a.id]?.[1] ?? 0));

/** The start number on its paint, readable on any colour. */
export function numberTag(n: number, paint: number) {
  const l = 0.3 * ((paint >> 16) & 255) + 0.59 * ((paint >> 8) & 255) + 0.11 * (paint & 255);
  return h('span.rc-no', { style: { background: hex(paint), color: l > 140 ? '#12110e' : '#fff' } }, String(n));
}

const LINE = (d: string) => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
export const ICONS = {
  close: LINE('M6 6l12 12M18 6L6 18'),
  prev: LINE('M14.5 5.5L8 12l6.5 6.5'),
  next: LINE('M9.5 5.5L16 12l-6.5 6.5'),
  check: LINE('M5 12.5l4.5 4.5L19 7.5'),
  sun: LINE('M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.5 1.5M17.2 17.2l1.5 1.5M18.7 5.3l-1.5 1.5M6.8 17.2l-1.5 1.5'),
  cloud: LINE('M7 18.5a4.3 4.3 0 0 1-.4-8.6A5.6 5.6 0 0 1 17.4 9 4.8 4.8 0 0 1 17 18.5z'),
  drizzle: LINE('M7 14.5a4 4 0 0 1-.4-8A5.4 5.4 0 0 1 17 6a4.4 4.4 0 0 1 0 8.5M9.5 18v1.5M14.5 18v1.5'),
  rain: LINE('M7 14a4 4 0 0 1-.4-8A5.4 5.4 0 0 1 17 5.5a4.4 4.4 0 0 1 0 8.5M8.5 17l-1.3 4M12.7 17l-1.3 4M16.9 17l-1.3 4'),
  wrench: LINE('M14.5 3.5a5 5 0 0 0-4.8 6.5L3.5 16.2l4.3 4.3 6.2-6.2a5 5 0 0 0 6.5-4.8l-3 3-3.3-.9-.9-3.3z'),
} as const;
export type IconName = keyof typeof ICONS;
export const rainIcon = (rain: number, cloud = 0): IconName => (rain > 0.45 ? 'rain' : rain > 0.06 ? 'drizzle' : cloud > 0.55 ? 'cloud' : 'sun');
export const rainWord = (rain: number, cloud = 0) => (rain > 0.8 ? 'Cloudburst' : rain > 0.45 ? 'Heavy rain' : rain > 0.06 ? 'Light rain' : cloud > 0.55 ? 'Cloudy' : 'Dry');
