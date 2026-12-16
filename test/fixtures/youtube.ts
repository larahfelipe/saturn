import { PassThrough } from 'node:stream';
import type { Readable } from 'node:stream';

import { Client } from '@distube/ytdl-core';
import type {
  Author,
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

import type { YouTubeClient } from '../../src/infrastructure/youtube/YouTubeTrackResolver.ts';

export interface VideoInfoOptions {
  readonly author?: Partial<Author>;
  readonly description?: string;
  readonly formats?: readonly VideoFormat[];
  readonly id?: string;
  readonly lengthSeconds?: number;
  readonly thumbnails?: readonly Thumbnail[];
  readonly title?: string;
}

export class FakeYouTubeClient implements YouTubeClient {
  readonly downloads: {
    info: VideoInfo;
    options: DownloadOptions | undefined;
    stream: PassThrough;
  }[] = [];
  readonly infoCalls: { options: LookupOptions | undefined; video: string }[] = [];
  readonly playlistCalls: { options: ListOptions | undefined; playlist: string }[] = [];
  readonly relatedCalls: { options: RelatedOptions | undefined; video: string }[] = [];
  readonly searchCalls: { options: SearchOptions; query: string }[] = [];
  readonly suggestionCalls: { options: DiscoveryOptions | undefined; query: string }[] = [];

  download(info: VideoInfo, options?: DownloadOptions): Readable {
    const stream = new PassThrough();
    options?.signal?.addEventListener('abort', () => stream.destroy(), { once: true });
    this.downloads.push({ info, options, stream });
    return stream;
  }

  getInfo(video: string, options?: LookupOptions): Promise<VideoInfo> {
    this.infoCalls.push({ options, video });
    return this.getInfoImpl(video, options);
  }

  getInfoImpl: (video: string, options?: LookupOptions) => Promise<VideoInfo> = () =>
    Promise.resolve(makeVideoInfo());

  getPlaylist(playlist: string, options?: ListOptions): Promise<PlaylistInfo> {
    this.playlistCalls.push({ options, playlist });
    return this.getPlaylistImpl(playlist, options);
  }

  getPlaylistImpl: (playlist: string, options?: ListOptions) => Promise<PlaylistInfo> = () =>
    Promise.reject(new Error('no playlist configured'));

  getRelated(video: string, options?: RelatedOptions): Promise<readonly VideoSummary[]> {
    this.relatedCalls.push({ options, video });
    return this.getRelatedImpl(video, options);
  }

  getRelatedImpl: (video: string, options?: RelatedOptions) => Promise<readonly VideoSummary[]> =
    () => Promise.resolve([]);

  getSuggestions(query: string, options?: DiscoveryOptions): Promise<readonly string[]> {
    this.suggestionCalls.push({ options, query });
    return this.getSuggestionsImpl(query, options);
  }

  getSuggestionsImpl: (query: string, options?: DiscoveryOptions) => Promise<readonly string[]> =
    () => Promise.resolve([]);

  search(query: string, options: SearchOptions): Promise<readonly VideoSummary[]> {
    this.searchCalls.push({ options, query });
    return this.searchImpl(query, options);
  }

  searchImpl: (query: string, options: SearchOptions) => Promise<readonly VideoSummary[]> = () =>
    Promise.resolve([makeVideoSummary()]);
}

export function makeFormat(overrides: Partial<VideoFormat> = {}): VideoFormat {
  return {
    audioBitrate: 160,
    audioCodec: 'opus',
    client: Client.VisionOS,
    codecs: 'opus',
    container: 'webm',
    hasAudio: true,
    hasVideo: false,
    isDrc: false,
    isDrm: false,
    isHLS: false,
    isLive: false,
    isOtf: false,
    itag: 251,
    mimeType: 'audio/webm; codecs="opus"',
    url: 'https://rr1---sn.googlevideo.com/videoplayback?itag=251',
    videoCodec: undefined,
    ...overrides,
  };
}

export function makePlaylistInfo(overrides: Partial<PlaylistInfo> = {}): PlaylistInfo {
  const id = overrides.id ?? 'PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI';
  return {
    author: {
      badges: [],
      id: undefined,
      name: 'Saturn',
      thumbnails: [],
      url: undefined,
      verified: false,
    },
    description: undefined,
    id,
    thumbnails: [],
    title: 'Road trip',
    url: `https://www.youtube.com/playlist?list=${id}`,
    videoCount: 2,
    videos: [makeVideoSummary({ id: 'aaaaaaaaaaa' }), makeVideoSummary({ id: 'bbbbbbbbbbb' })],
    viewCount: undefined,
    ...overrides,
  };
}

export function makeVideoInfo(options: VideoInfoOptions = {}): VideoInfo {
  const id = options.id ?? 'dQw4w9WgXcQ';
  return {
    captionTracks: [],
    client: Client.VisionOS,
    expiresAt: 0,
    formats: options.formats ?? [makeFormat()],
    hlsManifestUrl: undefined,
    playableAt: 0,
    playerResponse: {},
    relatedVideos: [],
    sabr: undefined,
    videoDetails: {
      author: {
        id: 'UCuAXFkgsw1L7xaCfnd5JJOw',
        name: 'Rick Astley',
        subscriberCount: undefined,
        thumbnails: [],
        url: 'https://www.youtube.com/@RickAstleyYT',
        verified: undefined,
        ...options.author,
      },
      availableCountries: undefined,
      category: undefined,
      chapters: [],
      description: options.description,
      id,
      isAgeRestricted: false,
      isFamilySafe: undefined,
      isLive: false,
      isUnlisted: undefined,
      isUpcoming: false,
      keywords: [],
      lengthSeconds: options.lengthSeconds ?? 213,
      likes: undefined,
      publishDate: undefined,
      storyboards: [],
      thumbnails: options.thumbnails ?? [
        { height: 90, url: `https://i.ytimg.com/vi/${id}/default.jpg`, width: 120 },
        { height: 720, url: `https://i.ytimg.com/vi/${id}/maxresdefault.jpg`, width: 1280 },
      ],
      title: options.title ?? 'Never Gonna Give You Up',
      uploadDate: undefined,
      url: `https://www.youtube.com/watch?v=${id}`,
      viewCount: undefined,
    },
    visitorData: undefined,
  };
}

export function makeVideoSummary(overrides: Partial<VideoSummary> = {}): VideoSummary {
  const id = overrides.id ?? 'dQw4w9WgXcQ';
  return {
    author: {
      badges: [],
      id: undefined,
      name: 'Rick Astley',
      thumbnails: [],
      url: undefined,
      verified: false,
    },
    badges: [],
    id,
    isLive: false,
    isUpcoming: false,
    lengthSeconds: 213,
    thumbnails: [],
    title: 'Never Gonna Give You Up',
    upcomingAt: undefined,
    url: `https://www.youtube.com/watch?v=${id}`,
    viewCount: undefined,
    ...overrides,
  };
}
