/**
 * Downloads one of the game's own files without ever hanging. A connection can die without saying so (a phone's
 * hotspot, a lift, a router that forgets): the browser then waits for minutes, and the loading screen with it. So a
 * download on which nothing at all arrives for a while is dropped and asked for again. The second time it goes without
 * credentials (the files need none): browsers keep a connection of its own for those, so it does not queue up
 * behind the dead one.
 *
 * Resolves to a whole Response (a 404 too, as fetch does); throws when the last try fails.
 */
export async function getFile(url: string): Promise<Response> {
  let why: unknown;
  for (let n = 0; n < PATIENCE.length; n++) {
    if (n) await new Promise((r) => setTimeout(r, 300 * n));
    try {
      return await attempt(url, PATIENCE[n], n % 2 === 1);
    } catch (e) {
      why = e;
      console.warn(`${url}: ${n ? `try ${n + 1}, ` : ''}${e instanceof Error ? e.message : e}`);
    }
  }
  throw why;
}

/** How long nothing may arrive (ms), per try: longer each time, for lines that are only slow. */
const PATIENCE = [5000, 8000, 15000, 25000];
/** When something last arrived, on any download: while others are coming in, this one is only waiting its turn. */
let heard = 0;

async function attempt(url: string, patience: number, fresh: boolean): Promise<Response> {
  const stop = new AbortController();
  heard = Math.max(heard, performance.now());
  let tick = performance.now();
  const watch = setInterval(() => {
    const now = performance.now();
    // The page itself was busy (or in the background): what came in meanwhile has yet to be read.
    if (now - tick > 1500) heard = now;
    tick = now;
    if (now - heard > patience) stop.abort(new Error('nothing arrives'));
  }, 500);
  try {
    const r = await fetch(url, { signal: stop.signal, ...(fresh ? { credentials: 'omit' as const } : {}) });
    heard = performance.now();
    if (r.status >= 500 || r.status === 429) throw new Error(`status ${r.status}`);
    // (A missing file is an answer too, and not every car has one; the page that comes with it is nothing to read.)
    if (!r.ok || !r.body) return r;
    const parts: Uint8Array<ArrayBuffer>[] = [], reader = r.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      heard = performance.now();
      if (done) break;
      parts.push(value);
    }
    const type = r.headers.get('content-type');
    return new Response(r.status === 204 || r.status === 304 ? null : new Blob(parts), { status: r.status, statusText: r.statusText, headers: type ? { 'content-type': type } : {} });
  } finally {
    clearInterval(watch);
  }
}
