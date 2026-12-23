import type { TrackFailure } from '../../../application/errors.ts';
import type { LoopMode } from '../../../domain/music/LoopMode.ts';
import type { Track } from '../../../domain/music/Track.ts';
import { LOOP_NAMES } from '../copy/loopText.ts';
import { TRACK_FAILURE_REASONS } from '../copy/trackFailureReasons.ts';
import { excerpt } from '../format/markdown.ts';
import { formatDuration } from '../format/time.ts';

/** Who last changed playback, or which song could not be played, shown on the card. */
export type CardNote =
  | {
      /** How many songs in a row could not be played, ending with `track`. */
      readonly count: number;
      readonly failure: TrackFailure;
      readonly kind: 'failed';
      readonly track: Track;
    }
  | { readonly enabled: boolean; readonly kind: 'autoplay'; readonly userId: string }
  | { readonly kind: 'loop'; readonly mode: LoopMode; readonly userId: string }
  | {
      readonly kind: 'pause' | 'previous' | 'resume' | 'shuffle' | 'stop';
      readonly userId: string;
    }
  | { readonly kind: 'seek'; readonly positionMs: number; readonly userId: string }
  | { readonly kind: 'skip'; readonly track: Track; readonly userId: string };

const MAX_QUOTED_TITLE = 60;

export function noteText(note: CardNote): string {
  if (note.kind === 'failed') {
    if (note.count > 1) return `⚠️ Skipped ${note.count} songs that could not be played`;
    const title = excerpt(note.track.title, MAX_QUOTED_TITLE);
    return `⚠️ Skipped “${title}”: ${TRACK_FAILURE_REASONS[note.failure]}`;
  }
  const user = `<@${note.userId}>`;
  switch (note.kind) {
    case 'autoplay': {
      return `${user} turned autoplay ${note.enabled ? 'on' : 'off'}`;
    }
    case 'loop': {
      return `${user} set the loop to ${LOOP_NAMES[note.mode].toLowerCase()}`;
    }
    case 'pause': {
      return `paused by ${user}`;
    }
    case 'previous': {
      return `${user} went back a song`;
    }
    case 'resume': {
      return `resumed by ${user}`;
    }
    case 'seek': {
      return `${user} jumped to ${formatDuration(note.positionMs)}`;
    }
    case 'shuffle': {
      return `shuffled by ${user}`;
    }
    case 'skip': {
      return `${user} skipped “${excerpt(note.track.title, MAX_QUOTED_TITLE)}”`;
    }
    case 'stop': {
      return `stopped by ${user}`;
    }
  }
}
