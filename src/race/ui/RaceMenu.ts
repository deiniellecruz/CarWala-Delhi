import type { Game } from '../../game/Game';
import type { Garage } from '../../ui/Garage';
import { PAINT_NAMES, silhouette } from '../../ui/Garage';
import type { Menu, RaceScreens, RaceTarget } from '../../ui/Menu';
import { h, hex } from '../../ui/dom';
import { PAINTS, carById, carClass } from '../../cars/catalog';
import { Track } from '../../circuit/Track';
import type { RaceLink } from '../link/types';
import { localLink, onlineLink } from '../link/index';
import { setTyreKind } from '../../cars/raceTyres';
import { raceCar } from '../setup';
import type { RaceSession } from '../RaceSession';
import { DEFAULT_SETTINGS, type RaceSettings, type Racer, type TyreKind } from '../types';
import { Lobby } from './Lobby';
import { results } from './Results';
import { GROUP_NAME, ICONS, TYRE_NAME, allowed, groupOf, rainIcon, rainWord, tyreFace } from './parts';
import { advice, lastsText, raceSky } from './tyreInfo';
import './race.css';

type View = 'entry' | 'joining' | 'lobby' | 'car' | 'results';

/** What you raced last time, for a lobby that is ready to go. */
interface Last { car: string; paint: number; number: number; tyre: TyreKind; settings: Partial<RaceSettings>; easy?: true }
const KEY = 'carwala.race';
const readLast = (): Partial<Last> => {
  try {
    const last = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Last>;
    // (From before there were bots one can beat: once back to those.)
    if (!last.easy && last.settings) last.settings.botSkill = 0;
    return last;
  } catch {
    return {};
  }
};

/**
 * Everything round a circuit race that is a menu: how to play (alone or online), the lobby, your
 * vehicle, the results, and what the pause menu offers in a race. One of these per page; `open` gives
 * it a room. The race itself is RaceSession's.
 */
export class RaceMenu implements RaceScreens {
  private view: View = 'entry';
  private link: RaceLink | null = null;
  private session: RaceSession | null = null;
  private lobby: Lobby | null = null;
  private lobbyEl: HTMLElement | null = null;
  private track: Track | null = null;
  private offLink: () => void = () => {};
  private error = '';
  private code = '';
  private group: 'all' | ReturnType<typeof groupOf> = 'all';
  private onBench = '';
  private benchTimer = 0;
  private fromTitle = true;
  /** A room is being left or joined: answers that come late are for nobody. */
  private turn = 0;

  constructor(private game: Game, private menu: Menu, private garage: Garage) {}

  // ---------- Opening and closing ----------

  open(target?: RaceTarget) {
    if (!this.link) this.fromTitle = this.menu.atTitle;
    if (this.link) return this.go(this.view === 'entry' || this.view === 'joining' ? 'lobby' : this.view);
    if (target === undefined) return this.go('entry');
    if (target === 'solo') return this.enter(localLink({ name: this.driver || 'You' }));
    void this.online(target);
  }

  private get driver() {
    return this.menu.net?.account?.name ?? this.game.save.data.settings.playerName ?? '';
  }

  private async online(target: Exclude<RaceTarget, 'solo'>) {
    const net = this.menu.net, t = ++this.turn;
    if (!net) return;
    this.error = '';
    this.go('joining');
    try {
      await net.ensureName(this.driver.trim());
      const link = await onlineLink(net, 'create' in target ? { create: { ...DEFAULT_SETTINGS, ...readLast().settings } } : target);
      if (t !== this.turn) return link.leave();
      this.enter(link);
    } catch (e) {
      if (t === this.turn) this.fail(e instanceof Error ? e.message : 'Couldn’t join. Try again.');
    }
  }

  private fail(text: string) {
    this.error = text;
    this.go('entry');
  }

  /** Into a room's lobby: with what you raced last time, and the circuit loading behind it. */
  enter(link: RaceLink) {
    this.link = link;
    const last = readLast();
    if (link.host === link.me && !link.code) link.set({ ...DEFAULT_SETTINGS, ...last.settings });
    const cars = allowed(link.settings, this.hostCar), car = cars.find((c) => c.id === (last.car ?? 'f1')) ?? cars[0];
    link.edit({ car: car.id, paint: last.paint ?? car.color, ...(last.number ? { number: last.number } : {}) });
    link.edit({ tyre: advice(link.settings, raceSky(link.seed, link.settings, car.id), 5125).find((a) => a.best)!.kind });
    this.lobby = new Lobby(link, { start: () => void this.start(), car: () => this.go('car'), help: (d) => this.help(d) }, this.driver || 'You');
    this.offLink = link.on((what) => this.changed(what));
    this.go('lobby');
    const t = this.turn;
    void Track.load().then((tr) => {
      this.track = tr;
      if (t === this.turn) this.lobby?.track(tr);
    }).catch((e) => console.warn(e));
    void import('../RaceSession').then(async ({ RaceSession }) => {
      // Left before it even began: the city stays as it is.
      if (t !== this.turn) return;
      const s = await RaceSession.open(this.game, link);
      // Left again while it was loading.
      if (t !== this.turn || this.link !== link) return void s.close();
      this.session = s;
    }).catch((e) => {
      console.warn(e);
      if (t !== this.turn) return;
      this.game.hud.toast('The circuit couldn’t load. Check your connection and try again.', 3.5);
      this.close();
    });
  }

  /** Back to the city, wherever in the race one is. */
  private close() {
    this.turn++;
    this.unbench();
    this.offLink();
    this.offLink = () => {};
    // (Still loading: the game knows it already.)
    const s = this.session ?? this.game.race as RaceSession | null, l = this.link;
    this.session = this.link = this.lobby = this.lobbyEl = null;
    if (s) void s.close();
    else l?.leave();
    this.view = 'entry';
    // To where the player came from: the title, or the wheel of their own car.
    this.menu.show(this.fromTitle ? 'title' : null);
  }

  private get hostCar() {
    return this.link?.racers.find((r) => r.id === this.link!.host)?.car ?? 'f1';
  }
  private get me(): Racer | undefined {
    return this.link?.racers.find((r) => r.id === this.link!.me);
  }

  private changed(what: 'racers' | 'settings' | 'phase' | 'results' | 'closed' | 'chat') {
    const link = this.link;
    if (!link) return;
    if (what === 'closed') {
      const why = link.reason;
      this.close();
      this.error = why;
      this.menu.show('race');
      return;
    }
    if (what === 'chat') return this.lobby?.syncChat();
    if (what === 'phase') {
      if (this.lobby) this.lobby.waiting = false;
      if (link.phase === 'lobby') return this.go('lobby');
      if (link.phase === 'results') return this.go('results');
      // To the grid: the lobby stays until the cars are there (see frame), also in place of an open picker.
      return this.go('lobby');
    }
    this.keep();
    this.lobby?.sync();
    if (this.view === 'car') {
      this.bench();
      this.menu.redrawRace();
    } else if (this.view === 'results') this.menu.redrawRace();
  }

  /** Driving help: the player's own setting, kept with the others. */
  private help(turn?: 1 | -1) {
    const s = this.game.settings, all = [['full', 'Easy'], ['brakes', 'Brakes only'], ['off', 'Off']] as const, i = Math.max(0, all.findIndex(([k]) => k === s.raceHelp));
    if (!turn) return all[i][1];
    const [k, name] = all[(i + turn + all.length) % all.length];
    s.raceHelp = k;
    this.game.save.touch();
    return name;
  }

  /** Remembers your car and (as host) the settings for next time. */
  private keep() {
    const me = this.me, link = this.link!;
    if (!me || link.phase !== 'lobby') return;
    const last = readLast(), mine = link.host === link.me;
    try {
      localStorage.setItem(KEY, JSON.stringify({ car: me.car, paint: me.paint, number: me.number, tyre: me.tyre, settings: mine ? link.settings : last.settings, easy: true }));
    } catch { /* private window: nothing kept */ }
  }

  /** Host: go. The circuit may still be loading: the button says how far it is. */
  private async start() {
    const link = this.link, lobby = this.lobby;
    if (!link || !lobby || lobby.waiting) return;
    lobby.waiting = true;
    lobby.syncGo();
    const t = this.turn;
    while (t === this.turn && !this.session) await new Promise((r) => setTimeout(r, 100));
    if (t !== this.turn) return;
    lobby.waiting = false;
    link.start();
  }

  // ---------- What the menu asks of it ----------

  private go(v: View) {
    const same = this.menu.screen === 'race' && this.view === v;
    if (this.view === 'car' && v !== 'car') this.unbench();
    this.view = v;
    if (v === 'car') this.bench(true);
    if (this.menu.screen !== 'race') this.menu.show('race');
    else this.menu.redrawRace(!same);
  }

  render() {
    this.menu.el.dataset.view = this.view;
    if (this.view === 'joining') return this.menu.panel('sm', '.race', 'Circuit race', null, [h('p.ui-text', { role: 'status' }, 'Joining…')]);
    if (!this.link || this.view === 'entry') return this.entry();
    if (this.view === 'car') return this.carView();
    if (this.view === 'results') return results(this.menu, this.link, this.session?.prize ?? 0, {
      again: () => this.link?.again(true), lobby: () => this.link?.again(), leave: () => this.close(),
    });
    if (!this.lobbyEl) {
      const code = this.link.code, sub = `Buddh International Circuit · ${this.lobby!.who}`;
      this.lobbyEl = this.menu.panel('lg', '.race.rc-wide', 'Circuit race', sub, this.lobby!.body, this.lobby!.foot);
      if (code) {
        const b = h('button.ui-btn.small.rc-code', { 'data-k': 'invite', title: 'Copy the invite link' }, h('span', {}, 'Room'), h('b', {}, code), h('span', {}, 'Copy invite')) as HTMLButtonElement;
        b.onclick = async () => {
          const say = b.lastElementChild!, link = this.link?.invite || code;
          try {
            await navigator.clipboard.writeText(link);
            say.textContent = 'Copied';
          } catch {
            say.textContent = 'Read them the code';
          }
          setTimeout(() => (say.textContent = 'Copy invite'), 1800);
        };
        this.lobbyEl.querySelector('.ui-close')!.before(b);
      }
    }
    return this.lobbyEl;
  }

  back() {
    if (this.view === 'car') return this.go('lobby');
    if (this.view === 'results' && this.link?.host === this.link?.me) return this.link!.again();
    if (this.link) return this.close();
    this.turn++;
    this.error = '';
    this.menu.goHome();
  }

  tab(d: -1 | 1) {
    if (this.view === 'car') this.stepCar(d);
  }
  alt() {
    if (this.view === 'lobby') this.go('car');
  }

  frame(dt: number) {
    const s = this.session, l = this.lobby;
    if (!l || !this.link || this.menu.screen !== 'race') return;
    if (this.view === 'lobby') {
      if (this.link!.phase !== 'lobby' && s?.ready) return this.menu.show(null);
      l.loading = !s;
      l.syncGo();
    }
    if (this.benchTimer > 0 && (this.benchTimer -= dt) <= 0) this.bench(true);
  }

  pauseRows() {
    const link = this.link, s = this.session;
    if (!link || !s || (link.phase !== 'race' && link.phase !== 'grid')) return null;
    const out = s.mine.standing.state !== 'racing', settings = () => this.menu.show('settings');
    return [
      { k: 'resume', label: 'Continue', sub: link.online ? 'The race is still going on' : 'Back to the race', run: () => this.menu.show(null), cls: '.hot' },
      ...(link.online ? [] : [{ k: 'again', label: 'Restart race', sub: 'Same grid, from the lights', run: () => { this.menu.show(null); link.again(true); } }]),
      { k: 'settings', label: 'Settings', sub: 'Graphics, sound, driving', run: settings },
      { k: 'controls', label: 'Controls', sub: 'Remap keys', run: () => this.menu.show('controls') },
      ...(out ? [] : [{ k: 'retire', label: 'Retire', sub: 'Park the car and watch the rest', run: () => { this.menu.show(null); s.retire(); }, cls: '.danger' }]),
      { k: 'leave', label: 'Leave race', sub: 'Back to the city, no prize', run: () => this.close(), cls: '.danger' },
    ];
  }

  // ---------- Alone or online ----------

  private entry() {
    const row = (k: string, label: string, sub: string, run: () => void, cls = '') =>
      h(`button.ui-row${cls}`, { onclick: run, 'data-k': k, ...(k === 'solo' ? { 'data-autofocus': '' } : {}) }, h('b', {}, label), h('small', {}, sub));
    const online = !!this.menu.onOnline && !!this.menu.net;
    const type = (el: HTMLInputElement, done: () => void) => {
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') return;
        e.stopPropagation();
        if (e.key === 'Enter') done();
      });
      el.addEventListener('keyup', (e) => e.stopPropagation());
      return el;
    };
    const settings = this.game.save.data.settings;
    const name = type(h('input.rc-in', { value: this.driver, maxLength: 20, placeholder: 'Your driver name', ariaLabel: 'Driver name', 'data-k': 'name',
      oninput: () => { settings.playerName = name.value; this.game.save.touch(); } }) as HTMLInputElement, () => code.focus());
    const join = () => {
      const c = code.value.trim().toUpperCase();
      if (c.length === 5) void this.online({ code: c });
      else {
        err.textContent = 'A room code is 5 letters and digits.';
        code.focus();
      }
    };
    const code = type(h('input.rc-in.rc-in-code', { value: this.code, maxLength: 5, placeholder: 'Room code', ariaLabel: 'Room code', autocomplete: 'off', spellcheck: false, 'data-k': 'code',
      oninput: () => (this.code = code.value) }) as HTMLInputElement, join);
    const err = h('p.rc-err', { role: 'alert' }, this.error);
    const signed = !!this.menu.net?.account;
    return this.menu.panel('sm', '.race', 'Circuit race', 'Buddh International Circuit', [
      err,
      h('nav.ui-rows', { ariaLabel: 'How to race' },
        row('solo', 'Race alone', 'Against up to 9 bots', () => this.open('solo'), '.hot'),
        online ? row('quick', 'Quick race', 'Join drivers who are racing now', () => void this.online({ quick: true })) : null,
        online ? row('create', 'Race with friends', 'Open a private room and send them its code', () => void this.online({ create: true })) : null),
      online ? h('div.rc-join', {}, code, h('button.ui-btn', { 'data-k': 'join', onclick: join }, 'Join')) : null,
      online && !signed ? h('label.rc-name', {}, h('span', {}, 'Driving as'), name) : null,
    ].filter((x): x is HTMLElement => !!x));
  }

  // ---------- Your vehicle ----------

  /** Puts the picked vehicle on the turntable (`now`: at once; else when only its numbers changed, nothing). */
  private bench(now = false) {
    const me = this.me;
    if (!me) return;
    const sig = `${me.car}|${me.paint}`;
    // Only other tyres: their colour changes, the car stays.
    if (sig === this.onBench) return setTyreKind(this.game.car.car, me.tyre);
    if (!now) {
      this.benchTimer = 0.12;
      return;
    }
    this.onBench = sig;
    this.garage.bench(me.car, raceCar(carById(me.car), me.paint).owned);
    setTyreKind(this.game.car.car, me.tyre);
  }

  private unbench() {
    this.benchTimer = 0;
    if (!this.onBench) return;
    this.onBench = '';
    setTyreKind(this.game.car.car, null);
    this.garage.benchDone();
  }

  private cars() {
    const all = allowed(this.link!.settings, this.hostCar);
    return { all, shown: this.group === 'all' ? all : all.filter((c) => groupOf(c.id) === this.group) };
  }

  private stepCar(d: -1 | 1) {
    const { all } = this.cars(), i = all.findIndex((c) => c.id === this.me?.car);
    this.pickCar(all[(i + d + all.length) % all.length].id);
  }

  private pickCar(id: string) {
    const me = this.me;
    if (!me || me.car === id) return;
    // Its own colour, unless one was chosen.
    const chosen = me.paint !== carById(me.car).color;
    this.link!.edit({ car: id, ...(chosen ? {} : { paint: carById(id).color }) });
  }

  private carView() {
    const link = this.link!, me = this.me!, s = link.settings, def = carById(me.car), { all, shown } = this.cars();
    const length = this.track?.length ?? 5125, sky = raceSky(link.seed, s, me.car), tips = advice(s, sky, length);
    const locked = s.vehicles === 'same' && link.host !== link.me;
    const groups = [...new Set(all.map((c) => groupOf(c.id)))];
    if (this.group !== 'all' && !groups.includes(this.group)) this.group = 'all';
    const number = (d: number) => link.edit({ number: ((me.number - 1 + d + 99) % 99) + 1 });
    const custom = h('input', { type: 'color', value: hex(me.paint), ariaLabel: 'Any colour', onchange: (e: Event) => link.edit({ paint: parseInt((e.target as HTMLInputElement).value.slice(1), 16) }) });
    const left = h('section.gx-card.car-detail.rc-car', { ariaLabel: def.name },
      h('h2.car-name', {}, def.name),
      h('div.car-class', {}, h('span', { className: `class-badge cls-${carClass(def)}` }, carClass(def)), h('span.rc-full', {}, 'Fully upgraded for the race')),
      h('div.rc-lab', {}, 'Paint'),
      h('div.rc-paints', { role: 'radiogroup', ariaLabel: 'Paint' },
        ...PAINTS.map((c, i) => h(`button${c === me.paint ? '.on' : ''}`, { role: 'radio', ariaChecked: String(c === me.paint), ariaLabel: PAINT_NAMES[i], title: PAINT_NAMES[i], 'data-k': `paint:${c}`, style: { background: hex(c) }, onclick: () => link.edit({ paint: c }) })),
        h(`label.mix${PAINTS.includes(me.paint) ? '' : '.on'}`, { title: 'Any colour' }, custom)),
      h('div.rc-numrow', { role: 'spinbutton', ariaLabel: 'Race number', ariaValueText: String(me.number), tabIndex: 0, 'data-step': '', 'data-k': 'number', onstep: (e: Event) => number((e as CustomEvent<number>).detail) },
        h('span.rc-lab', {}, 'Number'),
        h('span.rc-rule-v', {}, h('i', { html: ICONS.prev, onclick: () => number(-1) }), h('b', {}, String(me.number)), h('i', { html: ICONS.next, onclick: () => number(1) }))));
    const mid = Math.floor(s.laps / 2), at = [...new Set([0, mid, s.laps])];
    const right = h('section.gx-card.rc-tyre-card', { ariaLabel: 'Tyres for the start' },
      h('div.rc-forecast', { ariaLabel: 'Forecast' }, ...at.map((l) => {
        const w = sky[l].w;
        return h('div', {}, h('small', {}, l === 0 ? 'Start' : l === s.laps ? 'Finish' : `Lap ${l}`), h('span', { html: ICONS[rainIcon(w.rain, w.cloud)] }), h('b', {}, rainWord(w.rain, w.cloud)), h('small', {}, `Track ${Math.round(w.trackTemp)}°`));
      })),
      h('div.rc-tyre-list', { role: 'radiogroup', ariaLabel: 'Tyres' }, ...tips.map((t) =>
        h(`button${t.kind === me.tyre ? '.on' : ''}${t.wrong ? '.wrong' : ''}`, { role: 'radio', ariaChecked: String(t.kind === me.tyre), 'data-k': `tyre:${t.kind}`, onclick: () => link.edit({ tyre: t.kind }) },
          h('span.rc-ty', { html: tyreFace(t.kind) }),
          h('span.rc-tyre-t', {}, h('b', {}, TYRE_NAME[t.kind], t.best ? h('em', {}, 'Best to start') : null), h('small', {}, t.wrong ?? t.use)),
          h('span.rc-tyre-n', {}, h('b', {}, t.pace), h('small', {}, lastsText(t, s.laps)))))));
    const list = h('div.car-list', { role: 'listbox', ariaLabel: 'Vehicles' }, ...shown.map((c) =>
      h(`button.car-card${c.id === me.car ? '.sel' : ''}`, { role: 'option', ariaSelected: String(c.id === me.car), 'data-k': `car:${c.id}`, disabled: locked, onclick: () => (c.id === me.car ? this.go('lobby') : this.pickCar(c.id)) },
        h('span.cc-art', { html: silhouette(c, c.id === me.car ? me.paint : c.color) }),
        h('span', { className: `class-badge cls-${carClass(c)}` }, carClass(c)),
        h('span.cc-name', {}, c.name))));
    requestAnimationFrame(() => list.querySelector('.sel')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
    const seg = groups.length > 1 ? h('div.ui-seg.car-filter', { role: 'tablist', ariaLabel: 'Vehicle type' }, ...(['all', ...groups] as const).map((g) =>
      h(`button${g === this.group ? '.on' : ''}`, { role: 'tab', ariaSelected: String(g === this.group), 'data-k': `grp:${g}`, onclick: () => { this.group = g; this.menu.redrawRace(); } },
        g === 'all' ? 'All' : GROUP_NAME[g], h('span.count', {}, String(g === 'all' ? all.length : all.filter((c) => groupOf(c.id) === g).length))))) : null;
    return h('div.garage.rc-garage', { role: 'dialog', ariaLabel: 'Your car', 'data-view': 'cars' },
      h('header.gx-head', {},
        h('div.garage-title', {}, h('b', {}, 'Your car')),
        h('button.ui-close', { onclick: () => this.back(), title: 'Back to the lobby (Esc)', ariaLabel: 'Back to the lobby', 'data-k': 'close', html: ICONS.close })),
      h('div.gx-body.gx-cars.rc-pick', {}, left, right,
        h('div.car-rail', {}, h('div.rc-railhead', {}, locked ? h('p.rc-hint', {}, 'Everyone drives the host’s vehicle in this race.') : seg, h('button.ui-btn.primary.rc-done', { 'data-k': 'done', 'data-autofocus': '', onclick: () => this.go('lobby') }, 'Done')), list)));
  }
}

