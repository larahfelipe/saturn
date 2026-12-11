import type { Readable } from 'node:stream';

import type { Track } from '../../domain/music/Track.ts';

export interface AudioSource {
  open(signal: AbortSignal): Readable;
}

export interface ResolvedTrack {
  /** Other playable videos a search found, best first; none for a link. */
  readonly alternatives?: readonly TrackAlternative[];
  readonly source: AudioSource;
  readonly track: Track;
}

/** A video a search also found, to offer when the chosen one is the wrong song. */
export interface TrackAlternative {
  readonly artist: string | undefined;
  /** 0 for a live stream. */
  readonly durationMs: number;
  readonly title: string;
  /** A link the resolver resolves to this video. */
  readonly url: string;
}

export interface TrackRequest {
  /** A video link, or search terms. */
  readonly query: string;
  readonly requestedBy: string;
}

export interface TrackResolver {
  /** Throws instead of rejecting for a query it can never resolve, before any I/O. */
  resolve(request: TrackRequest, signal: AbortSignal): Promise<ResolvedTrack>;
}
