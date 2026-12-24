import type { LoopMode } from '../../../domain/music/LoopMode.ts';

export const LOOP_LABELS: Readonly<Record<LoopMode, string | undefined>> = {
  off: undefined,
  queue: '🔁 Looping the queue',
  track: '🔂 Looping this song',
};
export const LOOP_NAMES: Readonly<Record<LoopMode, string>> = {
  off: 'Off',
  queue: 'Queue',
  track: 'Song',
};
export const LOOP_MESSAGES: Readonly<Record<LoopMode, string>> = {
  off: 'Loop disabled ➡️',
  queue: 'Looping the queue 🔁',
  track: 'Looping the current song 🔂',
};

export function withLoopLabel(text: string, loop: LoopMode): string {
  const label = LOOP_LABELS[loop];
  return label === undefined ? text : `${text} · ${label}`;
}
