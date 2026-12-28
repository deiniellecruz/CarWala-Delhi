/** What an event with a story reports: he is in the van, it went well, it didn't, a pursuer was shaken off. */
export type JobNews = 'in' | 'done' | 'failed' | 'shaken' | null;

/**
 * An event that goes by what happens in it rather than by lines across the road (Kidnap, GangChase).
 * Progression makes it when the event starts, runs it while the clock does, and ends it.
 */
export interface Job {
  /** What to do now, for the event's panel. */
  readonly brief: string;
  /** Why it went wrong, for the results. */
  readonly why: string;
  /** Whether the ring over the road at the next checkpoint shows. */
  readonly gate: boolean;
  /** The player's car is on the start line; the count waits for this. */
  ready?(): Promise<void>;
  update(dt: number): JobNews;
  /** Over, or called off: puts everything back. */
  end(): void;
}
