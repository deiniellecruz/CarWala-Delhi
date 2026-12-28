/**
 * How a wheel is seen to turn. At 200 km/h it goes round two or three times between two pictures, and drawn as it stands
 * it would seem to jump about, stand still or run backwards. So it is turned on from picture to picture: by what it really
 * did as long as the eye can follow, by less and less more beyond, always the right way; and with speed it blurs
 * (`rollBlur`). A locked wheel stands still, a spinning one runs ahead of the road.
 */
const SEEN = 0.42, MOST = 0.2, TAU = Math.PI * 2;

/** The angle to draw next: from `angle`, with the wheel turning at `omega` rad/s for `dt` s. */
export function roll(angle: number, omega: number, dt: number): number {
  const step = Math.abs(omega) * dt, shown = step < SEEN ? step : SEEN + MOST * (1 - Math.exp((SEEN - step) / MOST));
  return (angle + Math.sign(omega) * shown) % TAU;
}

/** How blurred its spokes and lettering are: 0 up to about 30 km/h, 1 from about 90. */
export function rollBlur(omega: number): number {
  const k = Math.min(1, Math.max(0, (Math.abs(omega) - 26) / 50));
  return k * k * (3 - 2 * k);
}
