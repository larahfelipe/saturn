import type { Track } from '../../domain/music/Track.ts';
import type { TrackFailure } from '../errors.ts';

export type PlaybackEndReason = 'channel-empty' | 'connection-lost' | 'finished' | 'stopped';

/**
 * Hears what a guild's player does, synchronously and in order. A session
 * starts with `trackStarted` and, unless the player is disposed first, ends
 * with one `playbackEnded`.
 */
export interface PlaybackObserver {
  /** Something shown about the current track or the queue changed. */
  playbackChanged(guildId: string): void;
  playbackEnded(guildId: string, reason: PlaybackEndReason): void;
  /** The track that last started could not be played and was skipped. */
  trackFailed(guildId: string, track: Track, failure: TrackFailure): void;
  trackStarted(guildId: string, track: Track): void;
}
