import type { Menu } from '../../ui/Menu';
import { h, rupees } from '../../ui/dom';
import { silhouette } from '../../ui/Garage';
import { carById } from '../../cars/catalog';
import type { RaceLink } from '../link/types';
import { POINTS } from '../link/entry';
import type { Standing } from '../types';
import { lapTime, numberTag, raceTime } from './parts';

/** After the flag: the first three on their steps, then everyone in a table. */
export function results(menu: Menu, link: RaceLink, prize: number, act: { again(): void; lobby(): void; leave(): void }) {
  const list = link.results.length ? link.results : link.standings, host = link.host === link.me;
  const who = (id: number) => link.racers.find((r) => r.id === id);
  const done = list.filter((r) => r.state === 'finished'), quick = list.reduce<Standing | null>((a, r) => (r.best > 0 && (!a || r.best < a.best) ? r : a), null);
  const place = list.findIndex((r) => r.id === link.me) + 1, mine = list[place - 1];
  const step = (i: number) => {
    const r = done[i], p = r && who(r.id);
    if (!r || !p) return h('div.rc-step', { ariaHidden: 'true' });
    return h(`div.rc-step.p${i + 1}${r.id === link.me ? '.me' : ''}`, {},
      h('span.rc-step-art', { html: silhouette(carById(p.car), p.paint) }),
      h('b', {}, p.name), h('small', {}, i === 0 ? raceTime(r.time) : r.gap < 0 ? `+${-r.gap} lap${r.gap < -1 ? 's' : ''}` : `+${lapTime(r.time - done[0].time)}`),
      h('div.rc-block', {}, String(i + 1)));
  };
  const title = !mine || mine.state === 'out' ? 'Out of the race' : place === 1 ? 'You won' : `You finished ${place}${['st', 'nd', 'rd'][place - 1] ?? 'th'}`;
  const pts = (r: Standing, i: number) => (r.state === 'finished' ? (POINTS[i] ?? 0) + (quick?.id === r.id ? 1 : 0) : 0);
  const cell = (t: string, cls = '') => h(`span.${cls || 'c'}`, { role: 'cell' }, t);
  const table = h('div.rc-table', { role: 'table', ariaLabel: 'Results' },
    h('div.rc-tr.head', { role: 'row' }, cell(''), cell(''), cell('Driver'), cell('Vehicle'), cell('Time', 'n'), cell('Best lap', 'n'), cell('Stops', 'n'), cell('Points', 'n')),
    ...list.map((r, i) => {
      const p = who(r.id);
      if (!p) return null;
      const time = r.state === 'out' ? 'Retired' : r.state !== 'finished' ? 'Not finished' : i === 0 ? raceTime(r.time) : r.gap < 0 ? `+${-r.gap} lap${r.gap < -1 ? 's' : ''}` : `+${lapTime(r.time - done[0].time)}`;
      return h(`div.rc-tr${r.id === link.me ? '.me' : ''}${r.state === 'finished' ? '' : '.dnf'}`, { role: 'row' },
        cell(String(i + 1), 'pos'), numberTag(p.number, p.paint), h('b', { role: 'cell' }, p.name), cell(carById(p.car).name, 'car'),
        h('span.n', { role: 'cell' }, time, r.penalty > 0 ? h('em', { title: 'Penalties, counted in the time' }, `incl. ${r.penalty} s`) : null),
        cell(lapTime(r.best), quick?.id === r.id ? 'n.best' : 'n'), cell(String(r.stops), 'n'), cell(pts(r, i) ? String(pts(r, i)) : '–', 'n'));
    }));
  const facts = [prize > 0 ? `Prize ${rupees(prize)}` : null, mine && mine.best > 0 ? `Best lap ${lapTime(mine.best)}` : null].filter(Boolean).join(' · ');
  return menu.panel('lg', '.race.rc-results', title, facts || null,
    [h('div.rc-podium', {}, step(1), step(0), step(2)), table],
    host
      ? [h('button.ui-btn.primary', { 'data-k': 'again', 'data-autofocus': '', onclick: act.again }, 'Race again'), h('button.ui-btn', { 'data-k': 'lobby', onclick: act.lobby }, 'Lobby'), h('button.ui-btn.ghost', { 'data-k': 'leave', onclick: act.leave }, 'Leave')]
      : [h('p.rc-wait', { role: 'status' }, 'Waiting for the host to start the next race'), h('button.ui-btn', { 'data-k': 'leave', 'data-autofocus': '', onclick: act.leave }, 'Leave')]);
}
