import type { Track } from '../../domain/music/Track.ts';
import type { TrackAlternative } from '../ports/TrackResolver.ts';

export interface PlayRequest {
  readonly next?: boolean;
  readonly query: string;
  readonly requestedBy: string;
  readonly voiceChannelId: string;
}

export type PlayResult =
  | {
      readonly alternatives: readonly TrackAlternative[];
      readonly playlist?: QueuedPlaylist;
      readonly position: number;
      readonly requestId: string;
      readonly startsInMs: number | undefined;
      readonly status: 'queued';
      readonly track: Track;
    }
  | {
      readonly alternatives: readonly TrackAlternative[];
      readonly playlist?: QueuedPlaylist;
      readonly requestId: string;
      readonly status: 'playing';
      readonly track: Track;
    };

export interface QueuedPlaylist {
  /** Whether every video the playlist holds was queued. */
  readonly complete: boolean;
  /** How many of its videos were queued, from the first on. */
  readonly count: number;
  readonly title: string;
  readonly url: string;
}

export interface RadioRequest {
  readonly played: readonly Track[];
  readonly requestedBy: string;
  readonly seed: Track;
  readonly voiceChannelId: string;
}

export interface ReplayRequest {
  readonly requestedBy: string;
  readonly tracks: readonly Track[];
  readonly voiceChannelId: string;
}

export interface ReplayResult {
  readonly count: number;
  readonly track: Track;
}

export interface SwapRequest {
  readonly query: string;
  readonly requestId: string;
  readonly userId: string;
  readonly voiceChannelId: string | undefined;
}

export type SwapResult =
  | {
      readonly position: number;
      readonly previous: Track;
      readonly startsInMs: number | undefined;
      readonly status: 'queued';
      readonly track: Track;
    }
  | { readonly previous: Track; readonly status: 'playing'; readonly track: Track };

export interface Withdrawal {
  /** Whether the track was playing, and was skipped. */
  readonly playing: boolean;
  readonly track: Track;
}
