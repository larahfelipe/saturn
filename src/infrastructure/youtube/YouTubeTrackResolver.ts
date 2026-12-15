import type { Readable } from 'node:stream';

import { parseVideoId, SearchType, YtdlError, YtdlErrorCode } from '@distube/ytdl-core';
import type {
  Author,
  DiscoveryOptions,
  DownloadOptions,
  LookupOptions,
  RelatedOptions,
  SearchOptions,
  Thumbnail,
  VideoFormat,
  VideoInfo,
  VideoSummary,
} from '@distube/ytdl-core';

import {
  InvalidTrackUrlError,
  NoAudioFormatError,
  TrackNotFoundError,
  TrackResolutionError,
  TrackUnavailableError,
} from '../../application/errors.ts';
import type {
  QueryCompleter,
  ResolvedTrack,
  TrackAlternative,
  TrackRequest,
  TrackResolver,
  TrackSuggester,
} from '../../application/ports/TrackResolver.ts';
import { createTrack } from '../../domain/music/Track.ts';
import type { Track, TrackArtist } from '../../domain/music/Track.ts';
import { descriptionChapters } from './descriptionChapters.ts';

export interface YouTubeClient {
  download(video: VideoInfo, options?: DownloadOptions): Readable;
  getInfo(video: string, options?: LookupOptions): Promise<VideoInfo>;
  getRelated(video: string, options?: RelatedOptions): Promise<readonly VideoSummary[]>;
  getSuggestions(query: string, options?: DiscoveryOptions): Promise<readonly string[]>;
  search(
    query: string,
    options: SearchOptions & { readonly type: typeof SearchType.Video },
  ): Promise<readonly VideoSummary[]>;
}

const SUPPORTED_HOSTS: ReadonlySet<string> = new Set([
  'm.youtube.com',
  'www.youtube.com',
  'youtu.be',
  'youtube.com',
]);

/**
 * About a minute of audio at YouTube's bitrates, so playback continues while
 * ytdl resumes a stalled download once `YOUTUBE_REQUEST_TIMEOUT_MS` expires.
 */
export const READ_AHEAD_BYTES = 1024 * 1024;

export const YOUTUBE_REQUEST_TIMEOUT_MS = 10_000;

export const RESOLVE_TIMEOUT_MS = 20_000;

/** Enough results to skip a few unplayable ones, such as upcoming premieres. */
const SEARCH_LIMIT = 5;

/** A URL with a scheme, or a YouTube link written without one. */
const URL_PATTERN = /^(?:[a-z][\d+.a-z-]*:\/\/|(?:www\.|m\.)?(?:youtube\.com|youtu\.be)\/)/i;

export interface YouTubeTrackResolverOptions {
  readonly timeoutMs?: number;
}

const UNAVAILABLE_CODES: ReadonlySet<YtdlErrorCode> = new Set([
  YtdlErrorCode.AGE_RESTRICTED,
  YtdlErrorCode.MEMBERS_ONLY,
  YtdlErrorCode.NOT_FOUND,
  YtdlErrorCode.NOT_STARTED,
  YtdlErrorCode.PREMIUM_ONLY,
  YtdlErrorCode.PRIVATE,
  YtdlErrorCode.REGION_BLOCKED,
]);

export class YouTubeTrackResolver implements QueryCompleter, TrackResolver, TrackSuggester {
  readonly #client: YouTubeClient;
  readonly #timeoutMs: number;

  constructor(client: YouTubeClient, options: YouTubeTrackResolverOptions = {}) {
    this.#client = client;
    this.#timeoutMs = options.timeoutMs ?? RESOLVE_TIMEOUT_MS;
  }

  /**
   * YouTube's completions for search terms; none for a link. Sent without the
   * account cookie, like a signed-out search box.
   */
  async complete(query: string, signal: AbortSignal): Promise<readonly string[]> {
    const text = query.trim();
    if (text.length === 0 || URL_PATTERN.test(text)) return [];
    try {
      return await this.#client.getSuggestions(text, { signal });
    } catch (error) {
      if (signal.aborted) throw new TrackResolutionError('timed out', { cause: error });
      throw toResolutionError(error);
    }
  }

  /**
   * Looks up a YouTube link, or the first video a search for anything else
   * finds. Throws for an invalid link or an empty search before any request.
   */
  resolve(request: TrackRequest, signal: AbortSignal): Promise<ResolvedTrack> {
    const query = request.query.trim();
    if (URL_PATTERN.test(query)) {
      const url = query.includes('://') ? query : `https://${query}`;
      return this.#lookup(parseYouTubeVideoUrl(url), request.requestedBy, signal);
    }
    if (query.length === 0) throw new TrackNotFoundError();
    return this.#lookup({ search: query }, request.requestedBy, signal);
  }

  /** The track's YouTube Music radio: one request, sent without the account cookie. */
  async suggest(track: Track): Promise<readonly TrackAlternative[]> {
    const signal = AbortSignal.timeout(this.#timeoutMs);
    let related: readonly VideoSummary[];
    try {
      related = await this.#client.getRelated(track.id, { music: true, signal });
    } catch (error) {
      if (signal.aborted) throw new TrackResolutionError('timed out', { cause: error });
      throw toResolutionError(error);
    }
    return related
      .filter(({ id, isUpcoming }) => !isUpcoming && id !== track.id)
      .map((summary) => toAlternative(summary));
  }

  async #lookup(
    video: string | { readonly search: string },
    requestedBy: string,
    signal: AbortSignal,
  ): Promise<ResolvedTrack> {
    const lookup = AbortSignal.any([signal, AbortSignal.timeout(this.#timeoutMs)]);
    const request = async <T>(send: () => Promise<T>): Promise<T> => {
      try {
        return await send();
      } catch (error) {
        if (signal.aborted) throw signal.reason;
        if (lookup.aborted) throw new TrackResolutionError('timed out', { cause: error });
        throw toResolutionError(error);
      }
    };

    let videoId: string;
    let alternatives: readonly TrackAlternative[] = [];
    if (typeof video === 'string') {
      videoId = video;
    } else {
      const results = await request(() =>
        this.#client.search(video.search, {
          limit: SEARCH_LIMIT,
          signal: lookup,
          type: SearchType.Video,
        }),
      );
      const [match, ...others] = results.filter((result) => !result.isUpcoming);
      if (match === undefined) throw new TrackNotFoundError();
      videoId = match.id;
      alternatives = others
        .filter(({ id }) => id !== match.id)
        .map((summary) => toAlternative(summary));
    }
    const info = await request(() => this.#client.getInfo(videoId, { signal: lookup }));

    const format = selectAudioFormat(info.formats);
    const details = info.videoDetails;
    const durationMs = Number.isFinite(details.lengthSeconds)
      ? Math.max(0, Math.round(details.lengthSeconds * 1000))
      : 0;
    const track = createTrack({
      artist: toArtist(details.author),
      artworkUrl: selectArtwork(details.thumbnails),
      chapters: descriptionChapters(details.description, durationMs),
      durationMs,
      id: videoId,
      requestedBy,
      title: details.title.trim() || `YouTube video ${videoId}`,
      url: `https://www.youtube.com/watch?v=${videoId}`,
    });

    return {
      alternatives,
      source: {
        open: (streamSignal, startMs = 0) =>
          this.#client.download(info, {
            format,
            highWaterMark: READ_AHEAD_BYTES,
            signal: streamSignal,
            ...(startMs > 0 && { startTimeMs: startMs }),
          }),
        opus: isStereoOpus(format),
      },
      track,
    };
  }
}

/** Opus in any container FFmpeg reads; YouTube lists two channels for its Opus formats. */
export function isStereoOpus(format: VideoFormat): boolean {
  return format.audioCodec?.startsWith('opus') === true && (format.audioChannels ?? 2) === 2;
}

export function parseYouTubeVideoUrl(input: string): string {
  const url = URL.parse(input.trim());
  const videoId =
    url?.protocol === 'https:' && SUPPORTED_HOSTS.has(url.hostname)
      ? parseVideoId(url.href)
      : undefined;
  if (videoId === undefined) throw new InvalidTrackUrlError();
  return videoId;
}

export function selectAudioFormat(formats: readonly VideoFormat[]): VideoFormat {
  const score = (format: VideoFormat): number[] => [
    format.hasVideo ? 0 : 1,
    format.audioCodec?.startsWith('opus') ? 1 : 0,
    format.audioBitrate ?? 0,
  ];
  const [best] = formats
    .filter((format) => format.hasAudio && !format.isDrm)
    .map((format) => ({ format, score: score(format) }))
    .toSorted((a, b) => compareScores(b.score, a.score));
  if (best === undefined) throw new NoAudioFormatError();
  return best.format;
}

function compareScores(a: readonly number[], b: readonly number[]): number {
  for (const [index, value] of a.entries()) {
    const difference = value - (b[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

function selectArtwork(thumbnails: readonly Thumbnail[]): string | undefined {
  return thumbnails
    .filter((thumbnail) => URL.canParse(thumbnail.url))
    .reduce<Thumbnail | undefined>(
      (widest, thumbnail) =>
        widest === undefined || (thumbnail.width ?? 0) > (widest.width ?? 0) ? thumbnail : widest,
      undefined,
    )?.url;
}

function toAlternative(summary: VideoSummary): TrackAlternative {
  const seconds = summary.lengthSeconds ?? 0;
  const artist = summary.author.name?.replace(/ - Topic$/u, '').trim() ?? '';
  return {
    artist: artist.length > 0 ? artist : undefined,
    durationMs:
      summary.isLive || !Number.isFinite(seconds) ? 0 : Math.max(0, Math.round(seconds * 1000)),
    title: summary.title.trim() || `YouTube video ${summary.id}`,
    url: `https://www.youtube.com/watch?v=${summary.id}`,
  };
}

/** The channel as an artist, without the " - Topic" of YouTube's generated music channels. */
function toArtist(author: Author): TrackArtist | undefined {
  const name = author.name.replace(/ - Topic$/u, '').trim();
  if (name.length === 0) return undefined;
  const url = URL.parse(author.url);
  if (url?.protocol === 'http:') url.protocol = 'https:';
  return { name, url: url?.protocol === 'https:' ? url.href : undefined };
}

function toResolutionError(error: unknown): Error {
  if (!YtdlError.is(error)) return new TrackResolutionError('request failed', { cause: error });
  if (error.attempts.some(({ code }) => code === YtdlErrorCode.AUTH_FAILED))
    return new TrackResolutionError(YtdlErrorCode.AUTH_FAILED, { cause: error });
  if (UNAVAILABLE_CODES.has(error.code))
    return new TrackUnavailableError(error.code, { cause: error });
  if (error.code === YtdlErrorCode.NO_FORMAT) return new NoAudioFormatError({ cause: error });
  if (error.code === YtdlErrorCode.INVALID_URL) return new InvalidTrackUrlError({ cause: error });
  return new TrackResolutionError(error.code, { cause: error });
}
