import { h } from '../../ui/dom';
import { silhouette } from '../../ui/Garage';
import { carById } from '../../cars/catalog';
import type { RaceLink } from '../link/types';
import type { RaceSettings, Racer, TyreKind } from '../types';
import { MAX_RACERS, TYRES, TYRE_COLOR } from '../types';
import type { TrackLike } from './need';
import { lobbyMap } from './circuitMap';
import { ICONS, TYRE_NAME, TYRE_SHORT, numberTag, tyreFace } from './parts';
import { advice, raceSky, skyLine } from './tyreInfo';

/**
 * The race lobby: the circuit, the rules of this race, and who is on the grid. Built once and
 * changed in place, so nothing blinks when a setting or a driver changes.
 */

type Key = keyof RaceSettings;
interface Rule {
  k: Key;
  label: string;
  values: (s: RaceSettings, online: boolean) => [RaceSettings[Key], string][];
  hint: (s: RaceSettings) => string;
  /** Doesn't apply just now: what to show instead of the value. */
  off?: (s: RaceSettings) => string | null;
}
const rule = <K extends Key>(k: K, label: string, values: (s: RaceSettings, online: boolean) => [RaceSettings[K], string][], hint: (s: RaceSettings) => string, off?: Rule['off']): Rule => ({ k, label, values, hint, off }) as Rule;

const RULES: Rule[] = [
  rule('laps', 'Laps', () => [[1, '1 lap'], [3, '3 laps'], [5, '5 laps'], [10, '10 laps'], [20, '20 laps']], (s) => (s.laps < 5 ? 'A sprint: one set of tyres does it.' : s.mustStop ? 'Everyone has to stop once for tyres.' : 'Long enough that a pit stop can pay off.')),
  rule('vehicles', 'Vehicles', (_s, online) => [['any', 'Any'], ['f1', 'F1 only'], ['cars', 'Cars only'], ['bikes', 'Bikes only'], ['same', online ? 'Same as host' : 'All the same']], () => 'Every vehicle is unlocked and fully upgraded here.'),
  rule('fill', 'Grid', (_s, online) => [[0, online ? 'No bots' : 'Just you'], ...[2, 4, 6, 8, 10].map((n): [number, string] => [n, `${n} starters`])], () => 'Bots take the places nobody else does.'),
  rule('botSkill', 'Bots', () => [[0, 'Easy'], [1, 'Medium'], [2, 'Hard']], (s) => ['Slower than you with driving help on: you can win.', 'A fair fight.', 'On the limit, lap after lap.'][s.botSkill], (s) => (s.fill === 0 ? 'None' : null)),
  rule('weather', 'Weather', () => [['dry', 'Dry'], ['changeable', 'Changeable'], ['rain', 'Rain'], ['storm', 'Storm']], (s) => ({ dry: 'No rain.', changeable: 'Showers may come and go. Watch the forecast.', rain: 'Wet track, less grip, spray behind cars.', storm: 'Standing water: cars float on slicks.' })[s.weather]),
  rule('hour', 'Time', () => [[10, 'Morning'], [16, 'Afternoon'], [18.5, 'Sunset'], [21, 'Night']], (s) => (s.hour === 21 ? 'Under the floodlights, on a cooler track.' : s.hour === 18.5 ? 'Low sun, floodlights coming on.' : 'Daylight all the way.')),
  rule('contact', 'Contact', () => [['crash', 'Crashes'], ['ghost', 'Ghost cars']], (s) => (s.contact === 'crash' ? 'Cars hit each other for real.' : 'Cars pass through each other. No slipstream.')),
  rule('damage', 'Damage', () => [['full', 'Full'], ['light', 'Light'], ['off', 'Looks only']], (s) => ({ full: 'Crashes and fire make the car slow and hard to hold.', light: 'A little slower after a crash. No fires.', off: 'Dents show, the car drives the same.' })[s.damage]),
  rule('wear', 'Tyre wear', () => [['auto', 'Race distance'], ['real', 'Real'], ['off', 'Off']], (s) => ({ auto: 'Sped up to suit the number of laps.', real: 'As slow as on a real race weekend.', off: 'Tyres stay fresh.' })[s.wear]),
  rule('mustStop', 'Pit stop', () => [[false, 'Your choice'], [true, 'Compulsory']], (s) => (s.mustStop ? 'Stop once and use two dry compounds, or lose 30 seconds.' : 'Stop only if you want to.'), (s) => (s.laps < 5 ? 'From 5 laps' : null)),
  rule('slipstream', 'Slipstream', () => [[true, 'On'], [false, 'Off']], () => 'Faster on the straights close behind another car.', (s) => (s.contact === 'ghost' ? 'Off' : null)),
];

export interface LobbyActions {
  start(): void;
  car(): void;
  /** The player's own driving help: what it is now, or the next (or last) one. */
  help(turn?: 1 | -1): string;
}

export class Lobby {
  readonly body: HTMLElement[];
  readonly foot: HTMLElement[];
  private map = h('div.rc-map-box');
  private facts = h('dl.rc-facts');
  private hint = h('p.rc-hint', { ariaLive: 'polite' });
  private rules: { r: Rule; row: HTMLElement; out: HTMLElement; sig: string }[] = [];
  private grid = h('div.rc-grid', { role: 'list', ariaLabel: 'Drivers' });
  private mine = h('div.rc-mine');
  private count = h('span.rc-count');
  private help: HTMLElement;
  private sky = h('p.rc-sky');
  private go = h('button.ui-btn.primary.rc-go', { 'data-k': 'start', 'data-autofocus': '' }) as HTMLButtonElement;
  private chat: { log: HTMLElement; box: HTMLElement } | null = null;
  private sig = { grid: '', mine: '', go: '' };
  private best: TyreKind | null = null;
  private hinted: Key = 'laps';
  /** The circuit is still on its way. */
  loading = true;
  /** Start was pressed before the circuit was there. */
  waiting = false;

  constructor(private link: RaceLink, private act: LobbyActions, private name: string) {
    const rules = h('div.rc-rules', { role: 'group', ariaLabel: 'Race settings' });
    for (const r of RULES) {
      const out = h('b');
      const row = h('div.rc-rule', { role: 'spinbutton', ariaLabel: r.label, 'data-k': `rule:${r.k}`, 'data-step': '', tabIndex: 0 },
        h('span.rc-rule-l', {}, r.label),
        h('span.rc-rule-v', {},
          h('i', { html: ICONS.prev, onclick: (e: Event) => (e.stopPropagation(), this.turn(r, -1)) }), out,
          h('i', { html: ICONS.next, onclick: (e: Event) => (e.stopPropagation(), this.turn(r, 1)) })));
      row.addEventListener('click', () => this.turn(r, 1));
      row.addEventListener('step', (e) => this.turn(r, (e as CustomEvent<number>).detail > 0 ? 1 : -1));
      row.addEventListener('keydown', (e) => {
        if (e.code !== 'Enter' && e.code !== 'Space') return;
        e.preventDefault();
        e.stopPropagation();
        this.turn(r, 1);
      });
      for (const ev of ['focus', 'pointerenter']) row.addEventListener(ev, () => this.tell(r.k));
      this.rules.push({ r, row, out, sig: '' });
      rules.append(row);
    }
    this.go.onclick = () => this.press();
    this.help = this.helpRow();
    const cols = h('div.rc-lobby', {},
      h('section.rc-col', {}, h('h3.ui-group', {}, 'Circuit'), this.map, this.facts, this.sky),
      h('section.rc-col', {}, h('h3.ui-group', {}, 'Race'), rules, this.hint),
      h('section.rc-col', {}, h('h3.ui-group', {}, 'Your car'), this.mine, this.help, h('h3.ui-group', {}, 'Grid', this.count), this.grid, link.online ? this.chatBox() : null));
    this.body = [cols];
    this.foot = [this.go];
    this.sync();
    this.tell('laps');
  }

  /** Everyone's own business, whoever set the race up. */
  private helpRow() {
    const out = h('b'), show = (d?: 1 | -1) => {
      out.textContent = this.act.help(d);
      row.setAttribute('aria-valuetext', out.textContent);
    };
    const step = (d: 1 | -1) => (e: Event) => (e.stopPropagation(), show(d));
    const row: HTMLElement = h('div.rc-rule.rc-help', { role: 'spinbutton', ariaLabel: 'Driving help', 'data-k': 'help', 'data-step': '', tabIndex: 0, title: 'Easy slows down for corners and helps you turn' },
      h('span.rc-rule-l', {}, 'Driving help'),
      h('span.rc-rule-v', {}, h('i', { html: ICONS.prev, onclick: step(-1) }), out, h('i', { html: ICONS.next, onclick: step(1) })));
    row.addEventListener('click', () => show(1));
    row.addEventListener('step', (e) => show((e as CustomEvent<number>).detail > 0 ? 1 : -1));
    row.addEventListener('keydown', (e) => {
      if (e.code !== 'Enter' && e.code !== 'Space') return;
      e.preventDefault();
      e.stopPropagation();
      show(1);
    });
    show();
    return row;
  }

  private get host() {
    return this.link.me === this.link.host;
  }
  private get me() {
    return this.link.racers.find((r) => r.id === this.link.me);
  }

  track(t: TrackLike) {
    this.map.innerHTML = lobbyMap(t);
    this.length = t.length;
    const fact = (l: string, v: string) => h('div', {}, h('dt', {}, l), h('dd', {}, v));
    this.facts.replaceChildren(fact('Length', `${(t.length / 1000).toFixed(2)} km`), fact('Corners', String(t.corners.length)), this.distance = fact('Race', ''));
    this.sync();
  }
  private length = 5125;
  private distance: HTMLElement | null = null;

  private tell(k: Key) {
    this.hinted = k;
    const t = RULES.find((r) => r.k === k)!.hint(this.link.settings);
    if (this.hint.textContent !== t) this.hint.textContent = t;
  }

  /** The next or previous value of a setting. */
  private turn(r: Rule, d: 1 | -1) {
    const s = this.link.settings;
    this.tell(r.k);
    if (!this.host || r.off?.(s)) return;
    const v = r.values(s, this.link.online), i = v.findIndex(([x]) => x === s[r.k]);
    this.link.set({ [r.k]: v[(i + d + v.length) % v.length][0] });
  }

  private press() {
    if (this.host) this.act.start();
    else this.link.ready(!this.me?.ready);
  }

  /** Brings every part in line with the room; touches only what changed. */
  sync() {
    const { link } = this, s = link.settings, host = this.host, me = this.me;
    for (const x of this.rules) {
      const off = x.r.off?.(s) ?? null;
      const text = off ?? x.r.values(s, link.online).find(([v]) => v === s[x.r.k])?.[1] ?? String(s[x.r.k]);
      const sig = `${text}|${!!off}|${host}`;
      if (sig === x.sig) continue;
      x.sig = sig;
      x.out.textContent = text;
      x.row.setAttribute('aria-valuetext', text);
      x.row.classList.toggle('off', !!off);
      x.row.classList.toggle('ro', !host);
      x.row.tabIndex = host ? 0 : -1;
    }
    this.tell(this.hinted);
    const dd = this.distance?.querySelector('dd');
    if (dd) dd.textContent = `${((this.length * s.laps) / 1000).toFixed(0)} km`;
    if (me) this.syncMine(me, s);
    this.syncGrid(link.racers);
    this.syncGo();
  }

  private syncMine(me: Racer, s: RaceSettings) {
    const sky = raceSky(this.link.seed, s, me.car), tips = advice(s, sky, this.length);
    this.sky.replaceChildren(h('span', { html: ICONS[sky[0].w.rain > 0.45 ? 'rain' : sky[0].w.rain > 0.06 ? 'drizzle' : sky[0].w.cloud > 0.55 ? 'cloud' : 'sun'] }), skyLine(sky));
    // Whoever is on the tyres to start on stays on them when the race or its weather changes.
    const best = tips.find((t) => t.best)!.kind, was = this.best;
    this.best = best;
    if (was && was !== best && me.tyre === was) return this.link.edit({ tyre: best });
    const sig = [me.car, me.paint, me.number, me.tyre, best].join();
    if (sig === this.sig.mine) return;
    this.sig.mine = sig;
    const def = carById(me.car), had = document.activeElement instanceof HTMLElement && this.mine.contains(document.activeElement) ? document.activeElement.dataset.k : null;
    this.mine.replaceChildren(
      h('button.rc-mycar', { 'data-k': 'car', onclick: () => this.act.car(), title: 'Pick a vehicle, paint, number and tyres' },
        h('span.rc-mycar-art', { html: silhouette(def, me.paint) }),
        h('span.rc-mycar-t', {}, h('b', {}, def.name), h('small', {}, 'Change vehicle or paint')),
        numberTag(me.number, me.paint)),
      h('div.rc-tyres', { role: 'radiogroup', ariaLabel: 'Tyres for the start' }, ...TYRES.map((k) =>
        h(`button${k === me.tyre ? '.on' : ''}`, { role: 'radio', ariaChecked: String(k === me.tyre), 'data-k': `tyre:${k}`, title: `${TYRE_NAME[k]}: ${tips.find((t) => t.kind === k)!.use.toLowerCase()}`, onclick: () => this.link.edit({ tyre: k }) },
          h('span.rc-ty', { html: tyreFace(k) }), h('span', {}, TYRE_SHORT[k]), k === best ? h('em', {}, 'Best') : null))));
    if (had) this.mine.querySelector<HTMLElement>(`[data-k="${had}"]`)?.focus({ preventScroll: true });
  }

  private syncGrid(racers: Racer[]) {
    const { link } = this, sig = racers.map((r) => [r.id, r.name, r.car, r.paint, r.number, r.tyre, r.ready, link.points.get(r.id) ?? 0].join()).join('|') + link.host + this.host;
    if (sig === this.sig.grid) return;
    this.sig.grid = sig;
    const ready = racers.filter((r) => !r.bot && (r.ready || r.id === link.host)).length, people = racers.filter((r) => !r.bot).length;
    this.count.textContent = link.online && people > 1 ? `${ready} of ${people} ready` : `${racers.length} of ${MAX_RACERS}`;
    this.grid.replaceChildren(...racers.map((r) => {
      const pts = link.points.get(r.id);
      return h(`div.rc-racer${r.id === link.me ? '.me' : ''}${r.bot ? '.bot' : ''}`, { role: 'listitem' },
        numberTag(r.number, r.paint),
        h('b', {}, r.name),
        h('span.rc-racer-car', {}, carById(r.car).name),
        pts ? h('span.rc-pts', { title: 'Points in this room' }, `${pts} pts`) : null,
        h('i.rc-dot', { style: { borderColor: TYRE_COLOR[r.tyre as TyreKind] }, title: TYRE_NAME[r.tyre as TyreKind] }),
        r.bot ? h('span.rc-st', {}, 'Bot')
          : r.id === link.host && link.online ? h('span.rc-st.host', {}, 'Host')
          : link.online ? h(`span.rc-st${r.ready ? '.ok' : ''}`, {}, r.ready ? 'Ready' : 'Not ready') : h('span.rc-st', {}, 'You'),
        this.host && link.online && !r.bot && r.id !== link.me ? h('button.rc-kick', { title: `Remove ${r.name}`, ariaLabel: `Remove ${r.name}`, 'data-k': `kick:${r.id}`, html: ICONS.close, onclick: () => link.kick(r.id) }) : null);
    }));
  }

  /** The button that starts it: also while the circuit is still loading, and for a guest's Ready. */
  syncGo() {
    const { link } = this, me = this.me, wait = link.startsIn;
    let text: string;
    if (link.phase !== 'lobby') text = 'Lining up the cars';
    else if (this.waiting && this.loading) text = 'Preparing the circuit';
    else if (this.host) text = 'Start race';
    else text = me?.ready ? 'Ready · press to undo' : 'Ready';
    if (wait !== null && !this.waiting) text += ` · starts in ${Math.max(0, Math.ceil(wait))}`;
    const sig = `${text}|${!!me?.ready}|${this.waiting}|${link.phase}`;
    if (sig === this.sig.go) return;
    this.sig.go = sig;
    this.go.textContent = text;
    this.go.disabled = this.waiting || link.phase !== 'lobby';
    this.go.classList.toggle('done', !this.host && !!me?.ready);
  }

  private chatBox() {
    const log = h('div.rc-chat-log', { role: 'log', ariaLabel: 'Chat' });
    const input = h('input.rc-chat-in', { placeholder: 'Say something', maxLength: 120, ariaLabel: 'Chat message', 'data-k': 'chat' }) as HTMLInputElement;
    // Typing here drives nothing and closes nothing.
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') return input.blur();
      e.stopPropagation();
      if (e.key !== 'Enter' || !input.value.trim()) return;
      this.link.say(input.value.trim());
      input.value = '';
    });
    input.addEventListener('keyup', (e) => e.stopPropagation());
    const box = h('div.rc-chat', {}, log, input);
    this.chat = { log, box };
    this.syncChat();
    return box;
  }

  syncChat() {
    this.chat?.log.replaceChildren(...this.link.chat.slice(-3).map((c) => h('div', {}, h('b', {}, c.from), ` ${c.text}`)));
  }

  /** Shown to a guest under the title. */
  get who() {
    return this.link.online ? (this.host ? 'You set the race up' : 'The host sets the race up') : `${this.name} against bots`;
  }
}
