import type { Readable } from 'node:stream';

import {
  parsePlaylistId,
  parseVideoId,
  SearchType,
  YtdlError,
  YtdlErrorCode,
} from '@distube/ytdl-core';
import type {
  DiscoveryOptions,
  DownloadOptions,
  ListOptions,
  LookupOptions,
  PlaylistInfo,
  RelatedOptions,
  SearchOptions,
  Thumbnail,
  VideoFormat,
  VideoInfo,
  VideoSummary,
} from '@distube/ytdl-core';

import {
  EmptyPlaylistError,
  InvalidTrackUrlError,
  NoAudioFormatError,
  TrackNotFoundError,
  TrackResolutionError,
  TrackUnavailableError,
} from '../../application/errors.ts';
import type { UnavailableReason } from '../../application/errors.ts';
import type {
  LinkFinder,
  QueryCompleter,
  QueueRequest,
  ResolvedPlaylist,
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
  getPlaylist(playlist: string, options?: ListOptions): Promise<PlaylistInfo>;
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

/** A link in a message, up to the next space or Markdown delimiter around it. */
const MESSAGE_LINK_PATTERN = /https:\/\/[^\s"'()*<>[\]`|]+/gi;

const TRAILING_PUNCTUATION = /[!,.:;?]+$/;

export interface YouTubeTrackResolverOptions {
  readonly timeoutMs?: number;
}

const UNAVAILABLE_REASONS: ReadonlyMap<YtdlErrorCode, UnavailableReason> = new Map([
  [YtdlErrorCode.AGE_RESTRICTED, 'age-restricted'],
  [YtdlErrorCode.MEMBERS_ONLY, 'members-only'],
  [YtdlErrorCode.NOT_FOUND, 'not-found'],
  [YtdlErrorCode.NOT_STARTED, 'not-started'],
  [YtdlErrorCode.PREMIUM_ONLY, 'premium-only'],
  [YtdlErrorCode.PRIVATE, 'private'],
  [YtdlErrorCode.REGION_BLOCKED, 'region-blocked'],
]);

export class YouTubeTrackResolver
  implements LinkFinder, QueryCompleter, TrackResolver, TrackSuggester
{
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

  findLink(text: string): string | undefined {
    return text
      .matchAll(MESSAGE_LINK_PATTERN)
      .map(([link]) => link.replace(TRAILING_PUNCTUATION, ''))
      .find(
        (link) => youTubeVideoId(link) !== undefined || parseYouTubePlaylistUrl(link) !== undefined,
      );
  }

  /**
   * Looks up a YouTube video link, the videos of a playlist link when the
   * request has a playlist limit, or the first video a search for anything
   * else finds. Throws for an invalid link or an empty search before any
   * request.
   */
  resolve(request: QueueRequest, signal: AbortSignal): Promise<ResolvedPlaylist | ResolvedTrack>;
  resolve(request: TrackRequest, signal: AbortSignal): Promise<ResolvedTrack>;
  resolve(
    request: TrackRequest & { readonly playlistLimit?: number },
    signal: AbortSignal,
  ): Promise<ResolvedPlaylist | ResolvedTrack> {
    const query = request.query.trim();
    if (URL_PATTERN.test(query)) {
      const url = query.includes('://') ? query : `https://${query}`;
      const playlistId = parseYouTubePlaylistUrl(url);
      if (playlistId !== undefined && request.playlistLimit !== undefined) {
        return this.#playlist(playlistId, request.playlistLimit, request.requestedBy, signal);
      }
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
    const request = <T>(send: () => Promise<T>): Promise<T> => this.#request(send, signal, lookup);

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

  async #playlist(
    id: string,
    limit: number,
    requestedBy: string,
    signal: AbortSignal,
  ): Promise<ResolvedPlaylist> {
    const lookup = AbortSignal.any([signal, AbortSignal.timeout(this.#timeoutMs)]);
    const playlist = await this.#request(
      () => this.#client.getPlaylist(id, { limit, signal: lookup }),
      signal,
      lookup,
    );
    const tracks = playlist.videos
      .filter(({ isUpcoming }) => !isUpcoming)
      .map((summary) => summaryTrack(summary, requestedBy));
    if (tracks.length === 0) throw new EmptyPlaylistError();
    const title = playlist.title?.trim() ?? '';
    return {
      title: title.length > 0 ? title : 'YouTube playlist',
      tracks,
      truncated: playlist.videos.length >= limit && (playlist.videoCount ?? 0) > limit,
      url: `https://www.youtube.com/playlist?list=${id}`,
    };
  }

  /** Sends one request of a lookup, its failure mapped to the application's errors. */
  async #request<T>(send: () => Promise<T>, signal: AbortSignal, lookup: AbortSignal): Promise<T> {
    try {
      return await send();
    } catch (error) {
      if (signal.aborted) throw signal.reason;
      if (lookup.aborted) throw new TrackResolutionError('timed out', { cause: error });
      throw toResolutionError(error);
    }
  }
}

/** Opus in any container FFmpeg reads; YouTube lists two channels for its Opus formats. */
export function isStereoOpus(format: VideoFormat): boolean {
  return format.audioCodec?.startsWith('opus') === true && (format.audioChannels ?? 2) === 2;
}

/** The ID of a playlist page's link; `undefined` for any other link, and for mixes and account lists. */
export function parseYouTubePlaylistUrl(input: string): string | undefined {
  const url = URL.parse(input.trim());
  if (url?.protocol !== 'https:' || !SUPPORTED_HOSTS.has(url.hostname)) return undefined;
  return url.pathname === '/playlist' ? parsePlaylistId(url.href) : undefined;
}

export function parseYouTubeVideoUrl(input: string): string {
  const videoId = youTubeVideoId(input);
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

/** A video of a playlist as a track, until it is looked up before it plays. */
function summaryTrack(summary: VideoSummary, requestedBy: string): Track {
  const { durationMs, title, url } = toAlternative(summary);
  return createTrack({
    artist: toArtist(summary.author),
    artworkUrl: selectArtwork(summary.thumbnails),
    chapters: [],
    durationMs,
    id: summary.id,
    requestedBy,
    title,
    url,
  });
}

function toAlternative(summary: VideoSummary): TrackAlternative {
  const seconds = summary.lengthSeconds ?? 0;
  return {
    artist: toArtist(summary.author)?.name,
    durationMs:
      summary.isLive || !Number.isFinite(seconds) ? 0 : Math.max(0, Math.round(seconds * 1000)),
    title: summary.title.trim() || `YouTube video ${summary.id}`,
    url: `https://www.youtube.com/watch?v=${summary.id}`,
  };
}

/** The channel as an artist, without the " - Topic" of YouTube's generated music channels. */
function toArtist(author: {
  readonly name: string | undefined;
  readonly url: string | undefined;
}): TrackArtist | undefined {
  const name = author.name?.replace(/ - Topic$/u, '').trim() ?? '';
  if (name.length === 0) return undefined;
  const url = author.url === undefined ? null : URL.parse(author.url);
  if (url?.protocol === 'http:') url.protocol = 'https:';
  return { name, url: url?.protocol === 'https:' ? url.href : undefined };
}

function toResolutionError(error: unknown): Error {
  if (!YtdlError.is(error)) return new TrackResolutionError('request failed', { cause: error });
  if (error.attempts.some(({ code }) => code === YtdlErrorCode.AUTH_FAILED))
    return new TrackResolutionError(YtdlErrorCode.AUTH_FAILED, { cause: error });
  const unavailable = UNAVAILABLE_REASONS.get(error.code);
  if (unavailable !== undefined) return new TrackUnavailableError(unavailable, { cause: error });
  if (error.code === YtdlErrorCode.NO_FORMAT) return new NoAudioFormatError({ cause: error });
  if (error.code === YtdlErrorCode.INVALID_URL) return new InvalidTrackUrlError({ cause: error });
  return new TrackResolutionError(error.code, { cause: error });
}

function youTubeVideoId(input: string): string | undefined {
  const url = URL.parse(input.trim());
  return url?.protocol === 'https:' && SUPPORTED_HOSTS.has(url.hostname)
    ? parseVideoId(url.href)
    : undefined;
}
