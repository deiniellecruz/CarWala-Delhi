import { h, hex } from '../../ui/dom';
import { readPad } from '../../input/Input';
import { carById } from '../../cars/catalog';
import { RACE, S } from '../../sim/SimBridge';
import { RaceSound } from '../sound/RaceSound';
import { MAX_RACERS, TYRES, TYRE_COLOR, type RaceNews, type TyreKind } from '../types';
import { TYRE_SPEC, tyreLaps } from '../tyreModel';
import { forecast } from '../weather';
import type { SessionLike } from './need';
import { CarFigure } from './carFigure';
import { planOf, type Plan } from './circuitMap';
import { ICONS, TYRE_NAME, TYRE_SHORT, gapText, lapTime, rainIcon, rainWord, tyreFace } from './parts';
import { Timing } from './timing';
import { pickTyre } from './tyreInfo';
import './hud.css';

/** Sets an element's text only when it differs: the page is asked for nothing on a frame that changes nothing. */
class Text {
  private last = '';
  constructor(readonly el: HTMLElement) {}
  set(v: string) {
    if (v !== this.last) this.el.textContent = this.last = v;
  }
}
/** The same for a class that is on or off. */
class Flag {
  private last: boolean | null = null;
  constructor(readonly el: Element, private cls: string) {}
  set(on: boolean) {
    if (on !== this.last) this.el.classList.toggle(this.cls, (this.last = on));
  }
}

const nth = (n: number) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
const FLAGS: Record<string, string> = { yellow: 'Yellow flag: danger ahead, slow down', blue: 'Blue flag: let the faster car past', white: 'Last lap', chequered: 'Chequered flag' };
/** Metres before the pit entry at which the pit panel comes up. */
const PIT_CALL = 550;

interface Row { el: HTMLElement; place: Text; name: Text; gap: Text; tyre: HTMLElement; mark: HTMLElement; id: number; y: number; kind: string; state: string; me: Flag }

/**
 * What a driver sees in a race: order and gaps, lap and sector times, the circuit, the car's tyres and
 * damage, speed, and in time the pit panel. Everything sits at the edges, sized from the window's height.
 * Fast things (speed, clocks, dots) go every frame, the order five times a second, the weather once a second.
 */
export class RaceHud {
  private el = h('div.rh', { ariaHidden: 'true' });
  private timing: Timing;
  private sound: RaceSound;
  private off: () => void;
  private rows: Row[] = [];
  private lapT!: Text; private lapsT!: Text; private lastT!: Text; private bestT!: Text; private deltaT!: Text;
  private sect: { el: HTMLElement; t: Text; mark: string }[] = [];
  private placeT!: Text; private ofT!: Text;
  private speedT!: Text; private gearT!: Text; private revEl!: HTMLElement; private rev = -1; private hot!: Flag; private slip!: Flag;
  private figure!: CarFigure;
  private fitted!: HTMLElement; private fittedKind = '';
  private wxIcon!: HTMLElement; private wx = ''; private wxT!: Text; private wxNext!: Text;
  private plan!: Plan;
  private dots = new Map<number, { el: HTMLElement; x: number; y: number }>();
  private yellow!: SVGPathElement;
  private msg!: HTMLElement; private msgKind = ''; private msgT!: Text; private queue: { text: string; kind: string; hold: number }[] = []; private msgLeft = 0;
  private flagEl!: HTMLElement; private flag = ''; private flagLeft = 0;
  private lamps!: HTMLElement; private lit = -2; private lampsLeft = 0;
  private wrong!: Flag; private reset!: Text; private resetOn!: Flag;
  private due!: Flag;
  private pit!: HTMLElement; private pitHead!: Text; private pitClock!: Text; private pitOn = ''; private stop!: HTMLElement; private stopT!: Text; private stopOn!: Flag; private pitTiles: { el: HTMLElement; on: Flag; best: Flag; laps: Text }[] = [];
  private fix!: HTMLElement; private fixOn!: Flag; private fixT!: Text; private called = 0; private pitKind = '';
  private watch!: HTMLElement; private watchT!: Text; private watchOn!: Flag;
  private glass!: HTMLElement; private cabin!: Flag; private open = false; private glassOn = false; private glassAt = '';
  private deleted!: Flag; private racing!: Flag; private padOn!: Flag;
  private slow = 0; private second = 0; private limits = 0; private padWas: boolean[] = [];
  private keys: (e: KeyboardEvent) => void;

  constructor(private s: SessionLike) {
    const track = s.circuit.track;
    this.timing = new Timing(track.length, track.sectors, s.link.me);
    this.build();
    this.keys = (e) => this.key(e);
    addEventListener('keydown', this.keys, true);
    this.off = s.on((n) => this.news(n));
    this.sound = new RaceSound(s);
    document.body.append(this.el);
    document.body.classList.add('racing');
    const p = s.link.grid.indexOf(s.link.me);
    if (p >= 0 && s.link.now() < 0) this.say(`You start ${nth(p + 1)}`, 'me', 4);
  }

  dispose() {
    this.off();
    removeEventListener('keydown', this.keys, true);
    this.sound.dispose();
    this.el.remove();
    document.body.classList.remove('racing', 'race-mirror');
  }

  // ---------- Building ----------

  private build() {
    const { s } = this, link = s.link, me = link.racers.find((r) => r.id === link.me), def = carById(me?.car ?? 'f1');
    const text = (tag: 'b' | 'span' | 'small' | 'i', cls = '') => new Text(h(`${tag}${cls ? `.${cls}` : ''}` as 'b'));

    // The order, top left.
    this.lapsT = text('b');
    const list = h('div.rh-rows');
    for (let i = 0; i < Math.min(MAX_RACERS, Math.max(link.racers.length, 1)); i++) {
      const place = text('i'), name = text('b'), gap = text('span', 'g'), tyre = h('i.rh-dot'), mark = h('u');
      const el = h('div.rh-row', { style: { transform: `translateY(${i * 100}%)` } }, place.el, mark, name.el, gap.el, tyre);
      this.rows.push({ el, place, name, gap, tyre, mark, id: -1, y: i, kind: '', state: '', me: new Flag(el, 'me') });
      list.append(el);
    }
    list.style.setProperty('--n', String(this.rows.length));
    const tower = h('section.rh-tower', {}, h('header', {}, h('span', {}, 'Lap'), this.lapsT.el), list);

    // Lap times, top right.
    this.lapT = text('b', 'rh-lap'); this.lastT = text('b'); this.bestT = text('b'); this.deltaT = text('span', 'rh-delta');
    this.sect = [1, 2, 3].map((n) => {
      const t = text('span'), el = h('div', {}, h('small', {}, `S${n}`), t.el);
      return { el, t, mark: '' };
    });
    const del = h('em', {}, 'Lap deleted');
    const times = h('section.rh-times', {}, h('div.rh-now', {}, this.deltaT.el, this.lapT.el, del), h('div.rh-sect', {}, ...this.sect.map((x) => x.el)),
      h('div.rh-was', {}, h('span', {}, 'Last ', this.lastT.el), h('span', {}, 'Best ', this.bestT.el)));
    this.deleted = new Flag(times, 'deleted');

    // Weather and the circuit, bottom left.
    this.wxIcon = h('i'); this.wxT = text('b'); this.wxNext = text('span');
    const sky = h('div.rh-sky', {}, this.wxIcon, h('div', {}, this.wxT.el, this.wxNext.el));
    this.plan = planOf(s.circuit.track, 200, 150, 9);
    const map = h('div.rh-map', { html: `<svg viewBox="0 0 200 150"><path class="e" d="${this.plan.path(0, s.circuit.track.length)}"/><path class="lane-e" d="${this.plan.pit}"/><path class="t" d="${this.plan.path(0, s.circuit.track.length)}"/><path class="y"/><path class="lane" d="${this.plan.pit}"/>${this.plan.pitSign}</svg>` });
    this.yellow = map.querySelector('.y')!;
    this.due = new Flag(map, 'due');
    for (const r of link.racers) {
      const el = h(`i${r.id === link.me ? '.me' : ''}`, { style: { background: hex(r.paint) } });
      this.dots.set(r.id, { el, x: -1, y: -1 });
      map.append(el);
    }
    // One's own on top.
    const own = this.dots.get(link.me);
    if (own) map.append(own.el);

    // Tyres, damage and speed, bottom right.
    this.figure = new CarFigure(def.id, def.model, def.style);
    this.fitted = h('div.rh-fit');
    this.placeT = text('b'); this.ofT = text('span');
    this.speedT = text('b', 'rh-speed'); this.gearT = text('b', 'rh-gear');
    this.revEl = h('i');
    const rev = h('div.rh-rev', {}, this.revEl), tow = h('span.rh-tow', {}, 'Slipstream');
    this.hot = new Flag(rev, 'hot'); this.slip = new Flag(tow, 'on');
    const dash = h('section.rh-dash', {}, h('div.rh-car', {}, this.figure.el, this.fitted),
      h('div.rh-go', {}, h('div.rh-place', {}, this.placeT.el, this.ofT.el), tow, h('div.rh-read', {}, this.gearT.el, this.speedT.el, h('small', {}, 'km/h')), rev));

    // The middle: lights, flags, race control, wrong way.
    this.lamps = h('div.rh-lights', {}, ...Array.from({ length: 5 }, () => h('i')));
    this.flagEl = h('div.rh-flag', { role: 'status' });
    this.msgT = text('span');
    this.msg = h('div.rh-msg', { role: 'status' }, this.msgT.el);
    const wrong = h('div.rh-wrong', {}, 'Wrong way');
    this.wrong = new Flag(wrong, 'on');
    this.reset = text('span');
    const reset = h('div.rh-reset', {}, this.reset.el);
    this.resetOn = new Flag(reset, 'on');
    this.glass = h('div.rh-mirror');
    this.cabin = new Flag(this.el, 'cabin');
    this.open = def.model === 'f1' || def.style === 'bike' || def.style === 'auto';
    // (One stack, so nothing can cover anything else, however much there is to say.)
    const top = h('div.rh-top', {}, this.lamps, this.flagEl, h('div.rh-mid', {}, wrong, reset), this.msg);

    this.buildPit();
    this.watchT = text('b');
    this.watch = h('div.rh-watch', {}, h('button', { tabIndex: -1, ariaLabel: 'Previous driver', html: ICONS.prev, onclick: () => s.watch(-1) }), h('span', {}, 'Watching ', this.watchT.el), h('button', { tabIndex: -1, ariaLabel: 'Next driver', html: ICONS.next, onclick: () => s.watch(1) }));
    this.watchOn = new Flag(this.watch, 'on');
    this.racing = new Flag(this.el, 'driving');
    this.padOn = new Flag(this.el, 'pad');
    // A click picks and leaves no focus behind: Space is the handbrake, not that button again.
    for (const el of [this.pit, this.watch]) el.addEventListener('mousedown', (e) => e.preventDefault());
    this.el.append(this.glass, tower, times, h('section.rh-left', {}, sky, map), dash, top, this.pit, this.watch);
  }

  private buildPit() {
    const { s } = this;
    this.pitHead = new Text(h('b')); this.pitClock = new Text(h('b.rh-clock')); this.fixT = new Text(h('span'));
    const tiles = TYRES.map((k, i) => {
      const laps = new Text(h('small')), best = h('em', {}, 'Best');
      const el = h('button', { tabIndex: -1, onclick: () => this.pick(k) }, h('kbd', {}, String(i + 1)), h('span.rc-ty', { html: tyreFace(k) }), h('b', {}, TYRE_SHORT[k]), laps.el, best);
      this.pitTiles.push({ el, on: new Flag(el, 'on'), best: new Flag(el, 'best'), laps });
      return el;
    });
    this.fix = h('button.rh-fix', { tabIndex: -1, onclick: () => s.choose({ repair: !s.mine.plan.repair }) }, h('i', { html: ICONS.wrench }), this.fixT.el, h('kbd.k', {}, 'K'), h('kbd.p', {}, '▲'));
    this.fixOn = new Flag(this.fix, 'on');
    this.stopT = new Text(h('span'));
    this.stop = h('button.rh-stop', { tabIndex: -1, onclick: () => this.callStop() }, this.stopT.el, h('kbd.k', {}, 'P'), h('kbd.p', {}, 'RB'));
    this.stopOn = new Flag(this.stop, 'on');
    this.pit = h('section.rh-pit', {}, h('header', {}, this.pitHead.el, this.pitClock.el, this.stop, h('span.rh-how.k', {}, h('kbd', {}, 'Q'), h('kbd', {}, 'E'), ' or 1 to 5'), h('span.rh-how.p', {}, h('kbd', {}, '◀'), h('kbd', {}, '▶'))),
      h('div.rh-tiles', {}, ...tiles), this.fix);
  }

  // ---------- Every frame ----------

  update(dt: number) {
    const { s } = this, link = s.link, mine = s.mine, st = mine.standing, game = s.game, now = link.now();
    const driving = s.watching === null && st.state === 'racing';
    this.racing.set(driving);
    this.padOn.set(game.input.usingGamepad);
    this.pollPad();
    this.lights(dt);
    this.mirror();
    this.timing.update(now, link.standings, mine.lapInvalid);
    if (driving) this.drive(now);
    this.moveDots();
    this.talk(dt);
    this.panel(dt);
    this.wrong.set(driving && mine.wrongWay);
    this.resetOn.set(mine.resetIn > 0);
    if (mine.resetIn > 0) this.reset.set(`Back on the track in ${Math.ceil(mine.resetIn)}`);
    if ((this.slow -= dt) <= 0) {
      this.slow = 0.2;
      this.order();
      if (driving) this.figure.update(game.sim.race, st.tyre, mine.damage);
      this.due.set(driving && st.state === 'racing' && s.pit.stage === 'none' && (s.called || this.worth()));
      if (this.fittedKind !== st.tyre) {
        this.fittedKind = st.tyre;
        this.fitted.innerHTML = `${tyreFace(st.tyre)}<span>${TYRE_SHORT[st.tyre]}</span>`;
      }
      if (mine.limits > this.limits) this.say(mine.limits % 3 ? `Track limits: lap deleted, warning ${mine.limits} of 3` : 'Track limits: lap deleted', 'bad', 3);
      this.limits = mine.limits;
      const w = s.watching;
      this.watchOn.set(w !== null);
      if (w !== null) this.watchT.set(link.racers.find((r) => r.id === w)?.name ?? '');
    }
    if ((this.second -= dt) <= 0) {
      this.second = 1;
      this.weather(now);
    }
    this.sound.update(dt);
  }

  private drive(now: number) {
    const { s } = this, c = s.game.sim.curr, t = this.timing;
    this.speedT.set(String(Math.round(Math.abs(c[S.speed]) * 3.6)));
    const gear = c[S.gear];
    this.gearT.set(gear < 0 ? 'R' : gear === 0 ? 'N' : String(gear));
    const rev = Math.round(Math.min(1, c[S.rpm] / this.redline) * 60);
    if (rev !== this.rev) {
      this.rev = rev;
      this.revEl.style.transform = `scaleX(${rev / 60})`;
      this.hot.set(rev >= 56);
    }
    this.slip.set(s.mine.slip > 0.25);
    this.deleted.set(s.mine.lapInvalid);
    // Tenths: a clock that runs in thousandths can't be read, and would redraw every frame.
    this.lapT.set(now < 0 ? '0.0' : lapTime(Math.max(0.05, now - t.lapFrom), 1));
    const d = t.delta;
    this.deltaT.set(d === null ? '' : `${d < 0 ? '−' : '+'}${Math.abs(d).toFixed(1)}`);
    if (d !== null) this.deltaT.el.dataset.d = d < 0 ? 'up' : 'down';
    for (let i = 0; i < 3; i++) {
      const x = t.sectors[i], el = this.sect[i];
      // The sector being driven runs along, in tenths; done, it stands there to the thousandth (a minute's worth: tenths).
      const run = now > 0 && i === t.sector && !(i === 0 && x.time), mark = run ? 'run' : x.mark;
      el.t.set(run ? lapTime(Math.max(0.05, now - t.sectorFrom), 1) : x.time ? lapTime(x.time, x.time < 60 ? 3 : 1) : '');
      if (el.mark !== mark) el.el.dataset.m = el.mark = mark;
    }
  }

  private get redline() {
    const sim = this.s.game.sim;
    return (this.red ||= sim.getParam(sim.paramIndex('redline')) || 7000);
  }
  private red = 0;

  private moveDots() {
    const track = this.s.circuit.track, p = this.plan;
    for (const r of this.s.link.standings) {
      const d = this.dots.get(r.id);
      if (!d) continue;
      if (r.state === 'out') {
        if (d.x !== -2) d.el.style.opacity = '0';
        d.x = -2;
        continue;
      }
      const at = track.at(r.s), q = r.inPit ? p.inLane(r.s) : null, x = Math.round((q ? q.x : p.px(at.x, at.z)) * 2) / 2, y = Math.round((q ? q.y : p.py(at.x, at.z)) * 2) / 2;
      if (x === d.x && y === d.y) continue;
      d.x = x;
      d.y = y;
      d.el.style.transform = `translate(${(x / 200) * 100}cqw, ${(y / 200) * 100}cqw) translate(-50%, -50%)`;
    }
  }

  /**
   * The rear-view mirror. Its picture is part of the game's canvas and the session says when there is one; here is
   * the housing round it. In the driver's seat the cabin's own mirror shows that picture and the order moves down,
   * out of its way; cars without one (F1, bikes, autos) keep this one there too.
   */
  private mirror() {
    const m = this.s.mirror, game = this.s.game, own = game.rig.inside && !(m?.framed ?? this.open);
    const on = !!m?.on && !own && !game.paused;
    this.cabin.set(!!m?.on && own);
    if (on !== this.glassOn) {
      this.glassOn = on;
      this.el.classList.toggle('mirror', on);
      document.body.classList.toggle('race-mirror', on);
      this.glassAt = '';
    }
    // Measured only when it comes, goes and when the window changes. (Under a menu the housing is hidden: no picture there either.)
    const at = on ? `${innerWidth}x${innerHeight}` : own ? 'own' : 'none';
    if (!m || at === this.glassAt) return;
    // (It is already on while the race loads, with this display still hidden: measured once there is something to measure.)
    const w = on ? this.glass.clientWidth : 0;
    if (on && !w) return;
    this.glassAt = at;
    if (!on) return own ? undefined : m.place(0, 0, 0, 0);
    // A pixel further on every side, under the rim: no gap at any zoom.
    const b = this.glass.getBoundingClientRect(), e = this.glass.clientLeft - 1;
    m.place(b.left + e, b.top + e, w + 2, this.glass.clientHeight + 2);
  }

  private lights(dt: number) {
    const on = this.s.link.lights(), now = this.s.link.now();
    if (on !== this.lit) {
      if (on === -1 && this.lit > 0) this.lampsLeft = 1.4;
      this.lit = on;
      [...this.lamps.children].forEach((x, i) => x.classList.toggle('on', i < on));
    }
    if (this.lampsLeft > 0) this.lampsLeft -= dt;
    this.lampsOn.set(on > 0 || (on === 0 && now > -8) || this.lampsLeft > 0);
  }
  private lampsOn_: Flag | null = null;
  private get lampsOn() {
    return (this.lampsOn_ ??= new Flag(this.lamps, 'show'));
  }

  // ---------- Five times a second ----------

  private order() {
    const { link, mine } = this.s, list = link.standings, laps = link.settings.laps;
    this.lapsT.set(`${Math.min(laps, mine.standing.lap + 1)}/${laps}`);
    const place = list.findIndex((r) => r.id === link.me) + 1;
    if (place) {
      this.placeT.set(nth(place));
      this.ofT.set(`of ${list.length}`);
    }
    this.lastT.set(lapTime(mine.standing.last));
    this.bestT.set(lapTime(mine.standing.best));
    list.forEach((r, i) => {
      // A row belongs to a driver and moves; it isn't rewritten when the order changes.
      let row = this.rows.find((x) => x.id === r.id);
      if (!row) {
        row = this.rows.find((x) => x.id === -1 || !list.some((y) => y.id === x.id));
        if (!row) return;
        const who = link.racers.find((x) => x.id === r.id);
        row.id = r.id;
        row.name.set(who?.name ?? '');
        row.mark.style.background = hex(who?.paint ?? 0x888888);
        row.me.set(r.id === link.me);
      }
      if (row.y !== i) row.el.style.transform = `translateY(${(row.y = i) * 100}%)`;
      row.place.set(String(i + 1));
      const state = r.state === 'out' ? 'out' : r.inPit ? 'pit' : r.state === 'finished' ? 'done' : '';
      if (row.state !== state) row.el.dataset.s = row.state = state;
      row.gap.set(state === 'out' ? 'Out' : state === 'pit' ? 'In pit' : link.phase === 'grid' ? '' : `${gapText(r.gap, i === 0)}${r.penalty ? ` +${r.penalty}s` : ''}`);
      if (row.kind !== r.tyre) row.tyre.style.borderColor = TYRE_COLOR[(row.kind = r.tyre) as TyreKind];
    });
  }

  private weather(now: number) {
    const { link, mine } = this.s, w = mine.weather, set = link.settings, icon = rainIcon(w.rain, w.cloud);
    if (icon !== this.wx) this.wxIcon.innerHTML = ICONS[(this.wx = icon)];
    this.wxT.set(w.rain <= 0.06 && w.water > 0.25 ? 'Wet track' : rainWord(w.rain, w.cloud));
    const wet = w.rain > 0.06, next = forecast(link.seed, set.weather, set.hour, now).find((x) => x.in > 0 && x.rain > 0.06 !== wet);
    this.wxNext.set(next ? `${wet ? 'Dry' : 'Rain'} in ${next.in / 60} min` : `Track ${Math.round(w.trackTemp)}°`);
  }

  // ---------- Messages ----------

  private name(id: number) {
    return this.s.link.racers.find((r) => r.id === id)?.name ?? 'A car';
  }

  /** Something to read at the top. One's own news goes first; when much happens the old news of others is dropped. */
  private say(text: string, kind: '' | 'me' | 'bad' | 'best' = '', hold = 2.6) {
    const m = { text, kind, hold };
    if (kind === 'me' || kind === 'bad') {
      this.queue.unshift(m);
      if (this.msgLeft > 0.4 && this.msgKind === '') this.msgLeft = 0.4;
    } else this.queue.push(m);
    while (this.queue.length > 3) this.queue.pop();
  }

  private talk(dt: number) {
    if (this.msgLeft > 0 && (this.msgLeft -= dt) <= 0) this.msg.classList.remove('on');
    if (this.msgLeft <= -0.15 || (this.msgLeft <= 0 && !this.msg.classList.contains('on'))) {
      const m = this.queue.shift();
      if (m) {
        this.msgT.set(m.text);
        this.msg.className = `rh-msg on ${m.kind}`;
        this.msgKind = m.kind;
        this.msgLeft = m.hold;
      }
    }
    if (this.flagLeft > 0 && (this.flagLeft -= dt) <= 0) this.setFlag('');
  }

  private setFlag(f: string, s?: number) {
    this.flag = f;
    this.flagEl.className = `rh-flag ${f}`;
    if (f) this.flagEl.textContent = f === 'green' ? 'Green flag' : FLAGS[f];
    const L = this.s.circuit.track.length;
    this.yellow.setAttribute('d', f === 'yellow' && s !== undefined ? this.plan.path(s - 220 + L, s + 60 + L) : '');
  }

  private news(n: RaceNews) {
    const me = 'id' in n && n.id === this.s.link.me;
    switch (n.t) {
      case 'lap':
        if (n.fastest) this.say(`Fastest lap: ${me ? 'you' : this.name(n.id)}, ${lapTime(n.time)}`, 'best');
        else if (me && n.best) this.say(`Your best lap: ${lapTime(n.time)}`, 'me');
        break;
      case 'penalty': {
        const why = { 'jump start': 'jump start', 'track limits': 'track limits', 'pit speed': 'speeding in the pits', 'no stop': 'no pit stop', ramming: 'causing a collision' }[n.why];
        this.say(me ? `${n.seconds} second penalty: ${why}` : `${this.name(n.id)}: ${n.seconds} s penalty, ${why}`, me ? 'bad' : '', me ? 4 : 2.6);
        break;
      }
      case 'flag':
        if (n.flag === 'green') {
          if (this.flag === 'yellow') this.setFlag('green');
          this.flagLeft = 2;
        } else {
          this.setFlag(n.flag, n.s);
          this.flagLeft = n.flag === 'yellow' ? 0 : 4;
        }
        break;
      case 'out':
        this.say(me ? (/^retired/i.test(n.why) ? 'You retired' : `Your race is over: ${n.why.toLowerCase()}`) : `${this.name(n.id)} is out`, me ? 'bad' : '', me ? 4 : 2.6);
        break;
      case 'pit':
        if (me && !n.in && n.seconds) this.say(`Stop: ${n.seconds.toFixed(1)} s, ${TYRE_NAME[n.tyre ?? this.s.mine.standing.tyre].toLowerCase()} tyres`, 'me', 3);
        break;
      default:
    }
  }

  // ---------- The pit panel ----------

  /** Is a stop worth it on this lap: worn or wrong tyres, damage, or the compulsory one still to do. */
  private worth() {
    const { link, mine } = this.s, set = link.settings, r = this.s.game.sim.race, d = mine.damage, t = TYRE_SPEC[mine.standing.tyre], water = mine.weather.water;
    if (set.laps - mine.standing.lap < 2) return false;
    for (let i = 0; i < 4; i++) if (r[i * RACE.stride + RACE.wear] > 0.5) return true;
    if (Math.max(d.front, d.rear, d.engine) > 0.3) return true;
    if (water < t.dry * 0.5 || water > t.flood * 1.3) return true;
    return set.mustStop && mine.standing.stops === 0 && mine.standing.lap >= Math.floor(set.laps * 0.35);
  }

  private panel(dt: number) {
    const { s } = this, { stage, seconds } = s.pit, track = s.circuit.track, st = s.mine.standing;
    if (this.called > 0) this.called -= dt;
    let on = '', head = '';
    if (s.watching === null && st.state === 'racing' && s.link.phase === 'race') {
      const to = (track.pit.enter - st.s + track.length) % track.length;
      if (stage === 'box') {
        on = 'box';
        head = 'In the box';
      } else if (stage === 'lane') {
        on = 'lane';
        head = 'Pit lane';
      } else if (stage === 'none' && ((to < PIT_CALL && (s.called || this.worth())) || this.called > 0)) {
        on = 'near';
        this.stopOn.set(s.called);
        this.stopT.set(s.called ? 'Stopping this lap' : 'Stop this lap');
        head = to < 1500 ? `Pit entry in ${Math.max(0, Math.round(to / 25) * 25)} m` : 'Next pit stop';
      }
    }
    if (on !== this.pitOn) {
      this.pitOn = on;
      this.pit.className = `rh-pit ${on ? 'on' : ''} ${on}`;
      this.pitKind = '';
    }
    if (!on) return;
    this.pitHead.set(head);
    this.pitClock.set(stage === 'box' ? Math.max(0, seconds).toFixed(1) : '');
    const plan = s.mine.plan, hurt = this.hurt(), sig = `${plan.tyre}${plan.repair}${hurt}${st.lap}`;
    if (sig === this.pitKind) return;
    this.pitKind = sig;
    const set = s.link.settings, left = Math.max(1, set.laps - st.lap), best = pickTyre(set, s.mine.weather.water, left, track.length, set.mustStop && st.stops === 0 ? st.tyre : undefined);
    TYRES.forEach((k, i) => {
      const x = this.pitTiles[i], n = tyreLaps(k, set, track.length);
      x.on.set(k === plan.tyre);
      x.best.set(k === best);
      x.laps.set(!Number.isFinite(n) || n >= left ? 'To the end' : `${Math.max(1, Math.round(n))} lap${Math.round(n) > 1 ? 's' : ''}`);
    });
    this.fixOn.set(plan.repair);
    this.fix.classList.toggle('none', !hurt);
    this.fixT.set(!hurt ? 'No damage' : plan.repair ? 'Repair damage' : 'Leave the damage');
  }

  private hurt() {
    const d = this.s.mine.damage;
    return Math.max(d.front, d.rear, d.left, d.right, d.engine) > 0.08 || d.lost !== 0;
  }

  private pick(k: TyreKind) {
    if (this.s.mine.plan.tyre !== k) this.s.choose({ tyre: k });
    this.sound.click();
    this.called = Math.max(this.called, 3.5);
  }

  private step(d: 1 | -1) {
    // The first press only opens the panel, so that nothing changes unseen.
    if (!this.pitOn) {
      this.called = 3.5;
      return;
    }
    const i = TYRES.indexOf(this.s.mine.plan.tyre);
    this.pick(TYRES[(i + d + TYRES.length) % TYRES.length]);
  }

  /** In at the end of this lap, or not after all. */
  private callStop() {
    this.s.callStop();
    this.sound.click();
    this.called = Math.max(this.called, 3.5);
  }

  private repair() {
    if (!this.pitOn || !this.hurt()) return;
    this.s.choose({ repair: !this.s.mine.plan.repair });
    this.sound.click();
    this.called = Math.max(this.called, 3.5);
  }

  /**
   * Q / E and 1 to 5 pick tyres, K the repair, P calls the stop. (Not the arrows: they steer, in the pit lane too.) Watching:
   * the arrows go from driver to driver.
   */
  private key(e: KeyboardEvent) {
    const { s } = this;
    if (s.game.paused || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.target instanceof HTMLInputElement) return;
    if (s.watching !== null) {
      const d = e.code === 'ArrowRight' || e.code === 'KeyE' ? 1 : e.code === 'ArrowLeft' || e.code === 'KeyQ' ? -1 : 0;
      if (d) s.watch(d as 1 | -1);
      return;
    }
    if (s.mine.standing.state !== 'racing' || s.link.phase !== 'race') return;
    const n = /^(?:Digit|Numpad)([1-5])$/.exec(e.code);
    if (n) this.pick(TYRES[+n[1] - 1]);
    else if (e.code === 'KeyQ' || e.code === 'BracketLeft') this.step(-1);
    else if (e.code === 'KeyE' || e.code === 'BracketRight') this.step(1);
    else if (e.code === 'KeyK') this.repair();
    else if (e.code === 'KeyP') this.callStop();
  }

  private pollPad() {
    if (!this.s.game.input.usingGamepad || this.s.game.paused) return;
    const pad = readPad(), was = this.padWas;
    if (!pad) return;
    const left = !!pad.buttons[14]?.pressed, right = !!pad.buttons[15]?.pressed, up = !!pad.buttons[12]?.pressed;
    const d = right && !was[1] ? 1 : left && !was[0] ? -1 : 0;
    if (d) {
      if (this.s.watching !== null) this.s.watch(d);
      else if (this.s.mine.standing.state === 'racing' && this.s.link.phase === 'race') this.step(d);
    }
    const rb = !!pad.buttons[5]?.pressed;
    if (rb && !was[3] && this.s.watching === null) this.callStop();
    was[3] = rb;
    if (up && !was[2]) this.repair();
    was[0] = left;
    was[1] = right;
    was[2] = up;
  }
}
