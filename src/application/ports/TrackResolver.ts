import type { Readable } from 'node:stream';

import type { Track } from '../../domain/music/Track.ts';

export interface AudioSource {
  /**
   * Streams the audio. From `startMs` on, the stream may start earlier, such as
   * at the start of the part of the file that holds it, but keeps the file's
   * timestamps, so the player can cut it at `startMs` exactly.
   */
  open(signal: AbortSignal, startMs?: number): Readable;
  /** Whether `open` streams stereo Opus, which plays without being encoded again. */
  readonly opus?: boolean;
}

export interface QueryCompleter {
  /** What a member may be searching for, having typed `query`, best first. */
  complete(query: string, signal: AbortSignal): Promise<readonly string[]>;
}

export interface ResolvedTrack {
  /** Other playable videos a search found, best first; none for a link. */
  readonly alternatives?: readonly TrackAlternative[];
  readonly source: AudioSource;
  readonly track: Track;
}

/** A video to offer a member: another search result, or a song like the one playing. */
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

export interface TrackSuggester {
  /** Songs like `track`, best first; may include songs already queued. */
  suggest(track: Track): Promise<readonly TrackAlternative[]>;
}
