/// <reference lib="webworker" />
/** Works out the circuit's meshes away from the game's own thread (about a second and a half). */
import { Track } from './Track';
import { barrierShape, groundShape, landShape, solids, withNormals, type Solid } from './surfaceMesh';
import { pieces } from './colliders';
import { pictures, type Pictures } from './surfaceTex';

const scope = self as unknown as DedicatedWorkerGlobalScope;

function shapes(track: Track) {
  const g = groundShape(track), b = barrierShape(track);
  return { paved: withNormals(g.paved), soft: withNormals(g.soft), kerbs: withNormals(g.kerbs), barrier: b.barrier, fence: b.fence, land: withNormals(landShape(track)) };
}
export type Shapes = ReturnType<typeof shapes>;
export type FromWorker = { pictures: Pictures } | { shapes: Shapes } | { solids: Solid[] };

/** Every buffer in it, to be handed over instead of copied. */
function buffers(o: unknown, into: Transferable[] = []): Transferable[] {
  if (ArrayBuffer.isView(o)) into.push(o.buffer as ArrayBuffer);
  else if (o && typeof o === 'object') for (const v of Object.values(o)) buffers(v, into);
  return into;
}

scope.onmessage = async (e: MessageEvent<string>) => {
  const track = await Track.load(e.data);
  const p = { pictures: pictures() } satisfies FromWorker;
  scope.postMessage(p, buffers(p));
  const s = { shapes: shapes(track) } satisfies FromWorker;
  scope.postMessage(s, buffers(s));
  const c = { solids: pieces(solids(track)) } satisfies FromWorker;
  scope.postMessage(c, buffers(c));
};
