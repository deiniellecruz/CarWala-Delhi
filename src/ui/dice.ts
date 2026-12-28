/** The dots of a die, as places in a 3 × 3 grid counted from the top left. */
const DOTS = [[4], [0, 8], [0, 4, 8], [0, 2, 6, 8], [0, 2, 4, 6, 8], [0, 2, 3, 5, 6, 8]];
/** How long it rolls (ms), and how long each side shows. */
const ROLL = 850, SIDE = 95;

const dots = (n: number) => DOTS[n - 1].map((d) => `<circle cx="${7 + (d % 3) * 5}" cy="${7 + Math.floor(d / 3) * 5}" r="1.7"/>`).join('');

/** A die showing `n` (1 to 6). */
export function diceFace(n: number) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = `<rect x="2" y="2" width="20" height="20" rx="4.5" fill="#fff" stroke="#0b0d12" stroke-width="1"/><g fill="#c8102e">${dots(n)}</g>`;
  return svg;
}

/** Rolls the die inside `button`, then calls `done`; stops quietly once `on` says no. */
export function rollDice(button: HTMLElement, on: () => boolean, done: () => void) {
  const face = button.querySelector('g')!, t0 = performance.now();
  const turn = () => {
    face.innerHTML = dots(1 + Math.floor(Math.random() * 6));
    if (!on()) return;
    if (performance.now() - t0 < ROLL) return void setTimeout(turn, SIDE);
    button.classList.remove('rolling');
    done();
  };
  turn();
}
