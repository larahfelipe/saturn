import type { NowPlaying } from '../../../application/music/GuildPlayer.ts';
import type { Control } from '../controls/Control.ts';
import { formatDuration } from '../format/time.ts';
import { LOOP_MESSAGES } from './loopText.ts';
import {
  ALREADY_PAUSED_MESSAGE,
  AUTOPLAY_MESSAGES,
  CONTROL_FAILED_MESSAGE,
  CONTROL_MESSAGES,
  EMPTY_QUEUE_MESSAGE,
  IDLE_MESSAGE,
  NOT_PAUSED_MESSAGE,
  QUEUE_SHUFFLED_MESSAGE,
} from './messages.ts';

export function controlMessage(control: Control): string {
  switch (control.kind) {
    case 'autoplay': {
      return AUTOPLAY_MESSAGES[control.enabled ? 'on' : 'off'];
    }
    case 'loop': {
      return LOOP_MESSAGES[control.mode];
    }
    case 'pause':
    case 'previous':
    case 'resume':
    case 'skip':
    case 'stop': {
      return CONTROL_MESSAGES[control.kind];
    }
    case 'seek': {
      return `Jumped to ${formatDuration(control.positionMs)} ⏩`;
    }
    case 'shuffle': {
      return QUEUE_SHUFFLED_MESSAGE;
    }
  }
}

/** Pausing a paused song and resuming a playing one succeed without changing anything. */
export function redundantMessage(
  control: Control,
  before: NowPlaying | undefined,
): string | undefined {
  if (before === undefined) return undefined;
  if (control.kind === 'pause' && before.paused) return ALREADY_PAUSED_MESSAGE;
  if (control.kind === 'resume' && !before.paused) return NOT_PAUSED_MESSAGE;
  return undefined;
}

export function unchangedMessage(control: Control, current: NowPlaying | undefined): string {
  if (control.kind === 'shuffle') return EMPTY_QUEUE_MESSAGE;
  return current === undefined ? IDLE_MESSAGE : CONTROL_FAILED_MESSAGE;
}
