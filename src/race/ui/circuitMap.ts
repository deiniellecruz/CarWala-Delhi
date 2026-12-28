import type { TrackLike } from './need';

/**
 * The circuit from above, as an SVG path fitted into a box. North up like the city maps
 * (x grows to the west, z to the north); the box turns on its side when that fills it better.
 */
export interface Plan {
  w: number;
  h: number;
  /** World to box. */
  px(x: number, z: number): number;
  py(x: number, z: number): number;
  /** The lap from s0 to s1 as path data. */
  path(s0: number, s1: number): string;
  /** The pit lane, set off from the track so that the two can be told apart, and its sign and way in as SVG. */
  pit: string;
  pitSign: string;
  /** Where a car in the lane shows, for metres along the lap. */
  inLane(s: number): { x: number; y: number };
  sign: { x: number; y: number };
}

/** Beside the track by this much at least, and the size of the sign (box units). */
const PIT_OFF = 10, SIGN_W = 27, SIGN_H = 15;

export function planOf(track: TrackLike, w: number, h: number, pad: number): Plan {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  const L = track.length;
  for (let s = 0; s < L; s += 12) {
    const p = track.at(s);
    x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x);
    z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z);
  }
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, W = x1 - x0, H = z1 - z0;
  const flat = Math.min((w - pad * 2) / W, (h - pad * 2) / H), turned = Math.min((w - pad * 2) / H, (h - pad * 2) / W);
  const turn = turned > flat * 1.12, k = turn ? turned : flat;
  const px = (x: number, z: number) => w / 2 + (turn ? z - cz : cx - x) * k;
  const py = (x: number, z: number) => h / 2 + (turn ? cx - x : cz - z) * k;
  const pt = (p: { x: number; z: number }) => `${px(p.x, p.z).toFixed(1)} ${py(p.x, p.z).toFixed(1)}`;
  const path = (a: number, b: number) => {
    const n = Math.max(2, Math.ceil((b - a) / 14));
    let d = '';
    for (let i = 0; i <= n; i++) d += `${i ? 'L' : 'M'}${pt(track.at(a + ((b - a) * i) / n))}`;
    return d;
  };
  // The lane runs so close to the straight that a map this small would draw them as one: it is moved out to its side
  // (the right), and comes in to the track where it leaves and joins it.
  const lane = track.pit, spots: [number, number, number, number][] = [], along: number[] = [];
  let near = lane.enter;
  for (let u = 0; u <= lane.length; u += 12) {
    const q = lane.at(u);
    let best = Infinity, at = near;
    for (let s = near - 6; s < near + 40; s += 2) {
      const p = track.at((s + L) % L), d = (p.x - q.x) ** 2 + (p.z - q.z) ** 2;
      if (d < best) (best = d), (at = s);
    }
    near = at;
    const p = track.at((at + L) % L), x = px(p.x, p.z), y = py(p.x, p.z), ox = px(p.x - p.dz * 100, p.z + p.dx * 100) - x, oy = py(p.x - p.dz * 100, p.z + p.dx * 100) - y, l = Math.hypot(ox, oy) || 1;
    const off = Math.max(Math.sqrt(best) * k, PIT_OFF * Math.min(1, Math.max(0, u - 60) / 200, (lane.length - u) / 90));
    along.push(at - lane.enter);
    spots.push([x + (ox / l) * off, y + (oy / l) * off, ox / l, oy / l]);
  }
  const inLane = (s: number) => {
    const d = (s - lane.enter + L) % L, i = along.findIndex((v) => v >= d), [x, y] = spots[i < 0 ? spots.length - 1 : i];
    return { x, y };
  };
  const pit = spots.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');
  // The sign: as near to the lane as it finds room clear of the track and the lane, the lane's middle first.
  const lines = [...spots.map(([x, y]) => [x, y, 4.5]), ...Array.from({ length: Math.ceil(L / 15) }, (_, n) => { const p = track.at(n * 15); return [px(p.x, p.z), py(p.x, p.z), 5.5]; })];
  let sign = { x: w / 2, y: SIGN_H }, least = Infinity;
  for (let i = 4; i < spots.length - 4; i++) for (let out = -46; out <= 46; out += 1.5) {
    const [x0, y0, nx, ny] = spots[i], x = x0 + nx * out, y = y0 + ny * out, cost = Math.abs(out) + Math.abs(i / spots.length - 0.5) * 24;
    if (cost >= least || x < SIGN_W / 2 + 1 || y < SIGN_H / 2 + 1 || x > w - SIGN_W / 2 - 1 || y > h - SIGN_H / 2 - 1) continue;
    if (lines.some(([a, b, r]) => Math.abs(a - x) < SIGN_W / 2 + r && Math.abs(b - y) < SIGN_H / 2 + r)) continue;
    least = cost;
    sign = { x, y };
  }
  const e = Math.min(spots.length - 2, Math.round(250 / 12)), a = spots[e], b = spots[e + 1], turnBy = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
  const pitSign = `<path class="way" d="M-4 -5.5L5.5 0L-4 5.5Z" transform="translate(${a[0].toFixed(1)} ${a[1].toFixed(1)}) rotate(${turnBy.toFixed(0)})"/>`
    + `<g class="sign" transform="translate(${sign.x.toFixed(1)} ${sign.y.toFixed(1)})"><rect x="${-SIGN_W / 2}" y="${-SIGN_H / 2}" width="${SIGN_W}" height="${SIGN_H}" rx="3"/><text y="4.4">PIT</text></g>`;
  return { w, h, px, py, path, pit, pitSign, inLane, sign };
}

/** The lobby's map: sectors in their colours, corner numbers beside the track, the start line. */
export function lobbyMap(track: TrackLike, w = 330, h = 212) {
  const p = planOf(track, w, h, 20), [a, b] = track.sectors, L = track.length;
  const sect = [[0, a], [a, b], [b, L]] as const;
  // (Left of the heading is (dz, -dx).) Numbers stand on the outside of their corner, a little off the asphalt,
  // and make room for each other and for the track where it doubles back.
  const road: [number, number][] = [];
  for (let m = 0; m < L; m += 20) {
    const q = track.at(m);
    road.push([p.px(q.x, q.z), p.py(q.x, q.z)]);
  }
  const spots = track.corners.map((c) => {
    const q = track.at(c.s), ox = -c.dir * q.dz, oz = c.dir * q.dx, x = p.px(q.x, q.z), y = p.py(q.x, q.z);
    const dx = p.px(q.x + ox * 100, q.z + oz * 100) - x, dy = p.py(q.x + ox * 100, q.z + oz * 100) - y, l = Math.hypot(dx, dy) || 1;
    return { n: c.n, x: x + (dx / l) * 13, y: y + (dy / l) * 13, hx: x, hy: y };
  });
  const push = (t: { x: number; y: number }, x: number, y: number, room: number) => {
    const dx = t.x - x, dy = t.y - y, d = Math.hypot(dx, dy) || 0.01;
    if (d >= room) return;
    t.x += (dx / d) * (room - d) * 0.5;
    t.y += (dy / d) * (room - d) * 0.5;
  };
  for (let k = 0; k < 60; k++)
    for (const t of spots) {
      for (const o of spots) if (o !== t) push(t, o.x, o.y, 14.5);
      for (const [x, y] of road) push(t, x, y, 11.5);
      for (const dx of [-9, 0, 9]) push(t, p.sign.x + dx, p.sign.y, 15);
      // Not further from its corner than one can follow.
      const dx = t.x - t.hx, dy = t.y - t.hy, d = Math.hypot(dx, dy);
      if (d > 22) {
        t.x = t.hx + (dx / d) * 22;
        t.y = t.hy + (dy / d) * 22;
      }
    }
  const nums = spots.map((t) => `<text x="${t.x.toFixed(1)}" y="${(t.y + 3.8).toFixed(1)}">${t.n}</text>`).join('');
  const s = track.at(0), sx = p.px(s.x, s.z), sy = p.py(s.x, s.z);
  const nx = p.px(s.x + s.dz * 100, s.z - s.dx * 100) - sx, ny = p.py(s.x + s.dz * 100, s.z - s.dx * 100) - sy, nl = Math.hypot(nx, ny) || 1;
  const fx = (nx / nl) * 7, fy = (ny / nl) * 7;
  return `<svg class="rc-map" viewBox="0 0 ${w} ${h}" role="img" aria-label="Map of the circuit with ${track.corners.length} corners and its pit lane">`
    + `<path d="${p.path(0, L)}" class="edge"/><path d="${p.pit}" class="pit-edge"/><path d="${p.pit}" class="pit"/>`
    + sect.map(([u, v], i) => `<path d="${p.path(u, v)}" class="s${i + 1}"/>`).join('')
    + `<path d="M${sx - fx} ${sy - fy}L${sx + fx} ${sy + fy}" class="line"/>${p.pitSign}${nums}</svg>`;
}
