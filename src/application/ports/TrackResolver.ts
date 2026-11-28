import type { Readable } from 'node:stream';

import type { Track } from '../../domain/music/Track.ts';

export interface AudioSource {
  open(signal: AbortSignal): Readable;
}

export interface ResolvedTrack {
  readonly source: AudioSource;
  readonly track: Track;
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
