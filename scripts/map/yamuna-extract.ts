/**
 * The OpenStreetMap extract of the Yamuna part (data/osm/yamuna.json), put together from what the others already
 * hold: Old Delhi's runs past its own edge, and gap.json has the roads out there. Added to it: the lanes along the
 * bank and the tracks down to the water, which OSM leaves out, and the Geeta Colony bridge over the river itself.
 *
 *   node scripts/map/yamuna-extract.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { M_LAT, M_LON, WORLD, toWorld } from '../../src/world/zones.ts';
import { riverside, type XZ } from '../../src/world/yamuna.ts';
import { ZONES } from './zones.ts';

type Geo = { lat: number; lon: number } | null;
interface Way { type: 'way'; id: number; nodes: number[]; geometry: Geo[]; tags: Record<string, string> }
const [south, west, north, east] = ZONES.yamuna.bbox, PAD = 0.002;
const xz = (g: Geo): XZ | null => { if (!g) return null; const p = toWorld(g.lat, g.lon); return [p.x, p.z]; };
const geo = ([x, z]: XZ) => ({ lat: +(WORLD.lat0 + z / M_LAT).toFixed(7), lon: +(WORLD.lon0 - x / M_LON).toFixed(7) });

const ways = new Map<number, Way>();
for (const f of ['starter', 'gap'])
  for (const e of (JSON.parse(readFileSync(`data/osm/${f}.json`, 'utf8')) as { elements: Way[] }).elements) {
    if (e.type !== 'way' || !e.tags || !e.geometry || ways.has(e.id)) continue;
    if (!e.geometry.some((g) => g && g.lat > south - PAD && g.lat < north + 0.004 && g.lon > west - PAD && g.lon < east)) continue;
    const t = e.tags, pts = e.geometry.map(xz).filter((p) => !!p);
    if (pts.every((p) => riverside(p[0], p[1]) < 0) || t.waterway || t.natural === 'water') continue;
    // (The railway comes down to the ground past the river: from here it must stay up on its bridge.)
    if (t.railway && !t.bridge) continue;
    // (Of the far side's roads, only the ones that come over.)
    if (f === 'gap' && pts.some((p) => p[1] > 7000)) continue;
    ways.set(e.id, e);
  }

let nodeId = 9e12, wayId = 9_100_000_001;
/** The node of a road already there nearest to a point (to within 12 m). */
const join = ([x, z]: XZ) => {
  let best: { id: number; g: Geo } | null = null, bd = 12;
  for (const w of ways.values()) {
    if (!w.tags.highway) continue;
    w.geometry.forEach((g, i) => {
      const p = xz(g), d = p ? Math.hypot(p[0] - x, p[1] - z) : Infinity;
      if (d < bd) {
        bd = d;
        best = { id: w.nodes[i], g };
      }
    });
  }
  return best as { id: number; g: Geo } | null;
};
const put = (tags: Record<string, string>, pts: XZ[], ends: [boolean, boolean] = [true, true]) => {
  const w: Way = { type: 'way', id: wayId++, nodes: [], geometry: [], tags };
  pts.forEach((p, i) => {
    const at = (i === 0 && ends[0]) || (i === pts.length - 1 && ends[1]) ? join(p) : null;
    if (((i === 0 && ends[0]) || (i === pts.length - 1 && ends[1])) && !at) throw new Error(`no road to join at ${p}`);
    w.nodes.push(at?.id ?? nodeId++);
    w.geometry.push(at?.g ?? geo(p));
  });
  ways.set(w.id, w);
};
// A service road OSM takes under the foot of the Geeta Colony ramp, where that is a metre or two up: it joins the
// slip road there instead, and starts again on the far side.
{
  const w = ways.get(175774741)!, k = w.geometry.findIndex((g) => { const p = xz(g); return !!p && Math.hypot(p[0] + 7186, p[1] - 5446) < 6; }), m = w.geometry.findIndex((g) => { const p = xz(g); return !!p && Math.hypot(p[0] + 7164, p[1] - 5555) < 6; });
  if (k < 0 || m < k) throw new Error('the Geeta Colony service road has changed');
  ways.set(wayId, { ...w, id: wayId++, nodes: w.nodes.slice(m), geometry: w.geometry.slice(m) });
  const slip = ways.get(175769938)!, end = slip.nodes.length - 1, i = Math.hypot(xz(slip.geometry[0])![0] + 7164, xz(slip.geometry[0])![1] - 5444) < 6 ? 0 : end;
  ways.set(w.id, { ...w, nodes: [...w.nodes.slice(0, k), slip.nodes[i]], geometry: [...w.geometry.slice(0, k), slip.geometry[i]] });
}
const PUSHTA = { highway: 'unclassified', name: 'Yamuna Pushta Road', lanes: '2', width: '6' };
put(PUSHTA, [[-7655, 4580], [-7664, 4606], [-7682, 4654], [-7722, 4722], [-7778, 4796], [-7855, 4876], [-7908, 4970], [-7946, 5066], [-7980, 5150], [-8004, 5215], [-8005, 5300], [-7980, 5410], [-7962, 5560], [-7950, 5690],
  [-7930, 5790], [-7886, 5870], [-7806, 5992], [-7700, 6100], [-7590, 6178], [-7486, 6252], [-7371, 6322], [-7240, 6436], [-7106, 6510], [-6972, 6578], [-6842, 6642], [-6712, 6704], [-6604, 6752], [-6530, 6738], [-6482, 6712], [-6442, 6684]]);
put({ highway: 'unclassified', name: 'Kisan Ghat Lane', lanes: '2', width: '5.2' }, [[-7373, 5068], [-7480, 5108], [-7640, 5130], [-7820, 5138], [-7980, 5150]]);
put({ highway: 'unclassified', name: 'Usmanpur Khadar Road', lanes: '2', width: '5.2' }, [[-7199, 5908], [-7340, 5962], [-7500, 6040], [-7620, 6080], [-7700, 6100]]);
// Down to the water's edge.
for (const l of [
  [[-7682, 4654], [-7706, 4660], [-7742, 4668]], [[-7946, 5066], [-7970, 5062], [-7988, 5056]], [[-8004, 5215], [-8040, 5222], [-8080, 5230]],
  [[-7806, 5992], [-7826, 6010], [-7846, 6030]], [[-7371, 6322], [-7384, 6340], [-7398, 6362]], [[-6842, 6642], [-6850, 6664], [-6860, 6688]],
] as XZ[][]) put({ highway: 'track', surface: 'dirt' }, l, [true, false]);
// The bridge OSM maps apart from its approaches, to the far bank and on.
const deck = { highway: 'secondary', name: 'Geeta Colony Road Flyover', bridge: 'yes', layer: '1', oneway: 'yes', lanes: '2' };
const over = (z0: number, z1: number, x0: number): XZ[] => Array.from({ length: 16 }, (_, i) => [x0 + ((-8420 - x0) * i) / 15, z0 + ((z1 - z0) * i) / 15]);
put(deck, over(5706, 5722, -7816), [true, false]);
put(deck, over(5694, 5709, -7818).reverse(), [false, true]);
// The open ground between the Ring Road and the river.
const field: XZ[] = [[-7680, 4690], [-7600, 4800], [-7510, 4990], [-7400, 5130], [-7310, 5290], [-7240, 5430], [-7262, 5560], [-7340, 5650], [-7936, 5668], [-7944, 5560], [-7962, 5410], [-7986, 5300], [-7986, 5222], [-7930, 5070], [-7890, 4975], [-7838, 4884], [-7780, 4800], [-7704, 4730], [-7680, 4690]];
put({ landuse: 'meadow' }, field, [false, false]);
ways.get(wayId - 1)!.nodes.splice(-1, 1, ways.get(wayId - 1)!.nodes[0]);

const elements = [...ways.values()];
writeFileSync('data/osm/yamuna.json', JSON.stringify({ elements }));
console.log(`yamuna: ${elements.length} ways`);
