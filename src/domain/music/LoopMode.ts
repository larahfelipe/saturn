/** Repeats nothing, the current track, or the whole queue as each track ends. */
export const LOOP_MODES = ['off', 'track', 'queue'] as const;

export type LoopMode = (typeof LOOP_MODES)[number];

export function isLoopMode(value: string): value is LoopMode {
  return (LOOP_MODES as readonly string[]).includes(value);
}
