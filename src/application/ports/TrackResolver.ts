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

export interface LinkFinder {
  /** The first link in `text` that the resolver can queue, as written there. */
  findLink(text: string): string | undefined;
}

export interface QueryCompleter {
  /** What a member may be searching for, having typed `query`, best first. */
  complete(query: string, signal: AbortSignal): Promise<readonly string[]>;
}

/** A request for what to queue: a video, a search, or a playlist's videos. */
export interface QueueRequest extends TrackRequest {
  /** Most videos to list when the query is a playlist link. */
  readonly playlistLimit: number;
}

/** A playlist's videos, each looked up again shortly before it plays. */
export interface ResolvedPlaylist {
  readonly title: string;
  /**
   * Its playable videos in playlist order, at most the request's limit, as
   * the playlist describes them: without chapters.
   */
  readonly tracks: readonly Track[];
  /** Whether the playlist holds more videos than were listed. */
  readonly truncated: boolean;
  readonly url: string;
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

/** Throws instead of rejecting for a query it can never resolve, before any I/O. */
export interface TrackResolver {
  resolve(request: QueueRequest, signal: AbortSignal): Promise<ResolvedPlaylist | ResolvedTrack>;
  /** Refuses a playlist link, as an invalid video link. */
  resolve(request: TrackRequest, signal: AbortSignal): Promise<ResolvedTrack>;
}

export interface TrackSuggester {
  /** Songs like `track`, best first; may include songs already queued. */
  suggest(track: Track): Promise<readonly TrackAlternative[]>;
}
