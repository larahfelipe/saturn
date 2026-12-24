import type { Track } from '../../domain/music/Track.ts';
import type { AudioSource } from '../ports/TrackResolver.ts';

export interface QueueEntry {
  /** Chosen by autoplay, not requested. */
  readonly autoplay?: true;
  readonly requestId: string;
  /** Unknown for a playlist's video until it is looked up, shortly before it plays. */
  source: AudioSource | undefined;
  track: Track;
}
