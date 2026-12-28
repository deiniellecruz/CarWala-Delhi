import type { Damage, TyreKind } from '../types';
import { TYRE_SPEC, tyreTemp } from '../tyreModel';
import { RACE } from '../../sim/SimBridge';

/**
 * Your car from above: its body panels turn from white to red as they are damaged, each tyre shows how warm
 * it is (blue cold, green right, red too hot) and how much is left. Attributes change only when they differ.
 */
type Shape = 'f1' | 'car' | 'bike' | 'trike';

const PANELS: Record<Shape, { d: string; k: keyof Pick<Damage, 'front' | 'rear' | 'left' | 'right' | 'engine'> }[]> = {
  f1: [
    { k: 'front', d: 'M27 9h46v6H56l2 26H42l2-26H27z' },
    { k: 'left', d: 'M41 44h7v42H34l-3-22z' },
    { k: 'right', d: 'M52 44h7l10 20-3 22H52z' },
    { k: 'engine', d: 'M43 89h14l-2 26H45z' },
    { k: 'rear', d: 'M31 118h38v9H31z' },
  ],
  car: [
    { k: 'front', d: 'M34 12q16-7 32 0l2 24q-18-6-36 0z' },
    { k: 'left', d: 'M32 40l9 3v46l-9 4z' },
    { k: 'right', d: 'M68 40l-9 3v46l9 4z' },
    { k: 'engine', d: 'M44 42h12v46H44z' },
    { k: 'rear', d: 'M32 97q18-5 36 0l-2 24q-16 5-32 0z' },
  ],
  bike: [
    { k: 'front', d: 'M36 36h28l-6 12H42z' },
    { k: 'left', d: 'M41 51h8v32h-8z' },
    { k: 'right', d: 'M51 51h8v32h-8z' },
    { k: 'engine', d: 'M43 86h14v5H43z' },
    { k: 'rear', d: 'M43 93h14l-3 8h-8z' },
  ],
  trike: [
    { k: 'front', d: 'M38 34q12-8 24 0l4 14H34z' },
    { k: 'left', d: 'M33 51h12v40H33z' },
    { k: 'right', d: 'M55 51h12v40H55z' },
    { k: 'engine', d: 'M47 51h6v40h-6z' },
    { k: 'rear', d: 'M33 94h34v22H33z' },
  ],
};
/** Tyres as [index in the physics, x, y, where the number goes]. */
const WHEELS: Record<Shape, [number, number, number, 'l' | 'r'][]> = {
  f1: [[0, 12, 22, 'l'], [1, 76, 22, 'r'], [2, 11, 88, 'l'], [3, 75, 88, 'r']],
  car: [[0, 17, 18, 'l'], [1, 71, 18, 'r'], [2, 17, 88, 'l'], [3, 71, 88, 'r']],
  bike: [[0, 44, 4, 'r'], [2, 44, 104, 'r']],
  trike: [[0, 44, 2, 'r'], [2, 17, 88, 'l'], [3, 71, 88, 'r']],
};
const PANEL_COLOR = ['rgba(255,255,255,0.3)', '#f3d34a', '#ff9a2e', '#ff4b3a'];

/** Blue below the window, green in it, orange and red above. */
function heatColor(kind: TyreKind, t: number) {
  const { lo, hi } = TYRE_SPEC[kind];
  return t < lo - 25 ? '#3d8bff' : t < lo ? '#48c7d8' : t <= hi ? '#3fcf6a' : t < hi + 15 ? '#ffa62b' : '#ff4b3a';
}

export class CarFigure {
  readonly el: SVGSVGElement;
  private panels: { k: keyof Damage; el: Element; last: number }[] = [];
  private tyres: { i: number; fill: SVGElement; text: Element; color: string; left: number }[] = [];

  constructor(car: string, model: string | undefined, style: string) {
    const shape: Shape = model === 'f1' ? 'f1' : style === 'bike' ? 'bike' : car === 'tuktuk' ? 'trike' : 'car';
    const svg = (this.el = document.createElementNS('http://www.w3.org/2000/svg', 'svg'));
    svg.setAttribute('viewBox', '-22 0 144 134');
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = PANELS[shape].map((p) => `<path d="${p.d}" fill="${PANEL_COLOR[0]}"/>`).join('')
      + WHEELS[shape].map(([, x, y, side]) => `<g><rect x="${x}" y="${y}" width="12" height="27" rx="3.5" class="tb"/><rect x="${x}" y="${y}" width="12" height="27" rx="3.5" class="tf"/><text x="${side === 'l' ? x - 4 : x + 16}" y="${y + 18}" text-anchor="${side === 'l' ? 'end' : 'start'}">100</text></g>`).join('');
    svg.querySelectorAll('path').forEach((el, i) => this.panels.push({ k: PANELS[shape][i].k, el, last: 0 }));
    svg.querySelectorAll('g').forEach((g, n) => {
      const fill = g.children[1] as SVGElement;
      this.tyres.push({ i: WHEELS[shape][n][0], fill, text: g.children[2], color: '', left: -1 });
    });
  }

  update(race: Float32Array, kind: TyreKind, d: Damage) {
    for (const p of this.panels) {
      const v = d[p.k] as number, n = v < 0.08 ? 0 : v < 0.35 ? 1 : v < 0.7 ? 2 : 3;
      if (n !== p.last) p.el.setAttribute('fill', PANEL_COLOR[(p.last = n)]);
    }
    for (const t of this.tyres) {
      const o = t.i * RACE.stride, left = Math.max(0, Math.round((1 - race[o + RACE.wear]) * 100));
      const color = heatColor(kind, tyreTemp(race[o + RACE.surface], race[o + RACE.core]));
      if (left === t.left && color === t.color) continue;
      if (color !== t.color) t.fill.setAttribute('fill', (t.color = color));
      t.fill.style.transform = `scaleY(${Math.max(0.06, left / 100)})`;
      t.text.textContent = String(left);
      t.text.setAttribute('class', left < 30 ? 'bad' : left < 45 ? 'low' : '');
      t.left = left;
    }
  }
}
