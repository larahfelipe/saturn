/** Repeats nothing, the current track, or the whole queue as each track ends. */
export const LOOP_MODES = ['off', 'track', 'queue'] as const;
const NEXT_LOOP_MODE: Readonly<Record<LoopMode, LoopMode>> = {
  off: 'queue',
  queue: 'track',
  track: 'off',
};

export type LoopMode = (typeof LOOP_MODES)[number];

export function isLoopMode(value: string): value is LoopMode {
  return (LOOP_MODES as readonly string[]).includes(value);
}

export function nextLoopMode(mode: LoopMode): LoopMode {
  return NEXT_LOOP_MODE[mode];
}
