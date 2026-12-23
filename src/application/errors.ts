import { SaturnError } from '../shared/errors.ts';

/** Why a track could not be played, for members and metrics. */
export type TrackFailure = 'lookup' | 'no-audio' | 'playback' | UnavailableReason;

/** Why YouTube will not play a video to anyone, or not to Saturn. */
export type UnavailableReason =
  | 'age-restricted'
  | 'members-only'
  | 'not-found'
  | 'not-started'
  | 'premium-only'
  | 'private'
  | 'region-blocked';

export type VoiceChannelProblem = 'afk' | 'full' | 'missing-permissions' | 'stage';

export abstract class UserInputError extends SaturnError {}

export class AlreadyPlayingError extends UserInputError {
  constructor() {
    super('Playback already started');
  }
}

export abstract class ExternalServiceError extends SaturnError {}

export class AudioStreamError extends ExternalServiceError {}

export class EmptyPlaylistError extends UserInputError {
  constructor() {
    super('The playlist has no playable videos');
  }
}

export class InvalidTrackUrlError extends UserInputError {
  constructor(options?: ErrorOptions) {
    super('Not a supported YouTube video URL', options);
  }
}

export class NoAudioFormatError extends ExternalServiceError {
  constructor(options?: ErrorOptions) {
    super('No playable audio format', options);
  }
}

export class NoPreviousTrackError extends UserInputError {
  constructor() {
    super('No track played before the current one');
  }
}

export class NoSuggestionsError extends UserInputError {
  constructor() {
    super('No new song is like the seed');
  }
}

export class NotInVoiceChannelError extends UserInputError {
  constructor() {
    super('The requester is not connected to a voice channel');
  }
}

export class NotListeningError extends UserInputError {
  constructor() {
    super("Requester is not in the bot's voice channel");
  }
}

export class NotRequesterError extends UserInputError {
  constructor() {
    super('Only the requester can change their request');
  }
}

export class PlaybackCancelledError extends SaturnError {
  constructor() {
    super('Playback was stopped before the request completed');
  }
}

export class PlayerUnavailableError extends SaturnError {
  constructor() {
    super('The player is no longer accepting requests');
  }
}

export class QueueFullError extends UserInputError {
  readonly limit: number;

  constructor(limit: number) {
    super(`The queue already holds ${limit} songs`);
    this.limit = limit;
  }
}

export class QueuePositionError extends UserInputError {
  readonly size: number;

  constructor(size: number) {
    super(`No song at that queue position; the queue holds ${size}`);
    this.size = size;
  }
}

export class RateLimitedError extends UserInputError {
  readonly retryAfterMs: number;

  constructor(retryAfterMs: number) {
    super(`Too many requests; allowed again in ${retryAfterMs} ms`);
    this.retryAfterMs = retryAfterMs;
  }
}

export class RequestNotFoundError extends UserInputError {
  constructor() {
    super('The requested song is no longer queued or playing');
  }
}

export class SeekPositionError extends UserInputError {
  readonly durationMs: number;

  constructor(durationMs: number) {
    super(`The position is past the end of the song (${durationMs} ms)`);
    this.durationMs = durationMs;
  }
}

export class SeekUnavailableError extends UserInputError {
  constructor() {
    super('A live stream has no position to seek to');
  }
}

export class TrackNotFoundError extends UserInputError {
  constructor() {
    super('No YouTube video matches the search');
  }
}

export class TrackResolutionError extends ExternalServiceError {
  readonly reason: string;

  constructor(reason: string, options?: ErrorOptions) {
    super(`Track resolution failed: ${reason}`, options);
    this.reason = reason;
  }
}

export class TrackUnavailableError extends UserInputError {
  readonly reason: UnavailableReason;

  constructor(reason: UnavailableReason, options?: ErrorOptions) {
    super(`Video unavailable: ${reason}`, options);
    this.reason = reason;
  }
}

export class VoiceChannelUnusableError extends UserInputError {
  readonly problem: VoiceChannelProblem;

  constructor(problem: VoiceChannelProblem) {
    super(`Cannot play in this voice channel: ${problem}`);
    this.problem = problem;
  }
}

export class VoiceConnectionError extends ExternalServiceError {}

/** What made a track fail to play. */
export function trackFailure(error: unknown): TrackFailure {
  if (error instanceof TrackUnavailableError) return error.reason;
  if (error instanceof NoAudioFormatError) return 'no-audio';
  if (error instanceof TrackResolutionError) return 'lookup';
  return 'playback';
}
