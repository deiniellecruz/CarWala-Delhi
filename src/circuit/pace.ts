/**
 * For long work on the game's own thread while the lobby is up: call the returned function between small steps. It only
 * makes way for a frame once `most` ms have gone by since the last time (a frame of the city costs more than most
 * steps: one after each step would make the opening several times longer than the work itself).
 */
export function pacer(most = 12): () => Promise<void> | void {
  let t = performance.now();
  return () => {
    if (performance.now() - t < most) return;
    return new Promise<void>((r) => setTimeout(() => {
      t = performance.now();
      r();
    }));
  };
}
