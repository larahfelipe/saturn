import type { LoopMode } from '../../domain/music/LoopMode.ts';
import type { Track } from '../../domain/music/Track.ts';

export interface NowPlaying {
  readonly autoplay: boolean;
  /** Whether autoplay chose the track, for the member who turned it on. */
  readonly autoplayed: boolean;
  readonly channelId: string | undefined;
  readonly elapsedMs: number;
  readonly hasPrevious: boolean;
  readonly loop: LoopMode;
  readonly paused: boolean;
  readonly track: Track;
}
