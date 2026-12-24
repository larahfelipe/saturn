import type { Track } from '../../domain/music/Track.ts';
import { trackFailure } from '../errors.ts';
import type { Logger } from '../ports/Logger.ts';
import type { PlaybackEndReason, PlaybackObserver } from '../ports/PlaybackObserver.ts';

export interface PlaybackAnnouncerOptions {
  readonly guildId: string;
  readonly logger: Logger;
  readonly observers: readonly PlaybackObserver[];
}

export class PlaybackAnnouncer {
  #closed = false;
  readonly #guildId: string;
  readonly #logger: Logger;
  readonly #observers: readonly PlaybackObserver[];
  /** Whether observers heard a track start since playback last ended. */
  #started = false;

  constructor(options: PlaybackAnnouncerOptions) {
    this.#guildId = options.guildId;
    this.#logger = options.logger;
    this.#observers = options.observers;
  }

  changed(): void {
    if (!this.#started) return;
    this.#notify((observer) => {
      observer.playbackChanged(this.#guildId);
    });
  }

  close(): void {
    this.#closed = true;
  }

  ended(reason: PlaybackEndReason): void {
    if (!this.#started) return;
    this.#started = false;
    this.#notify((observer) => {
      observer.playbackEnded(this.#guildId, reason);
    });
  }

  /**
   * Reports a track that could not be played. A video YouTube will not play
   * or a failed lookup is a warning; a failed stream or FFmpeg is an error.
   */
  trackFailed(track: Track, error: unknown): void {
    const failure = trackFailure(error);
    const context = { err: error, failure, trackId: track.id };
    if (failure === 'playback') this.#logger.error(context, 'track playback failed');
    else this.#logger.warn(context, 'track playback failed');
    this.#notify((observer) => {
      observer.trackFailed(this.#guildId, track, failure);
    });
  }

  trackStarted(track: Track): void {
    this.#started = true;
    this.#notify((observer) => {
      observer.trackStarted(this.#guildId, track);
    });
  }

  #notify(event: (observer: PlaybackObserver) => void): void {
    if (this.#closed) return;
    for (const observer of this.#observers) {
      try {
        event(observer);
      } catch (error) {
        this.#logger.error({ err: error }, 'playback observer failed');
      }
    }
  }
}
