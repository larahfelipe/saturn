import { SearchType, YtdlError, YtdlErrorCode } from '@distube/ytdl-core';
import type { VideoFormat } from '@distube/ytdl-core';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  EmptyPlaylistError,
  InvalidTrackUrlError,
  NoAudioFormatError,
  TrackNotFoundError,
  TrackResolutionError,
  TrackUnavailableError,
} from '../../../../src/application/errors.ts';
import type { ResolvedPlaylist } from '../../../../src/application/ports/TrackResolver.ts';
import {
  parseYouTubePlaylistUrl,
  parseYouTubeVideoUrl,
  READ_AHEAD_BYTES,
  selectAudioFormat,
  YouTubeTrackResolver,
} from '../../../../src/infrastructure/youtube/YouTubeTrackResolver.ts';
import { makeTrack } from '../../../fixtures/tracks.ts';
import {
  FakeYouTubeClient,
  makeFormat,
  makePlaylistInfo,
  makeVideoInfo,
  makeVideoSummary,
} from '../../../fixtures/youtube.ts';

const URL_OK = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const URL_CHANNEL = 'https://www.youtube.com/@RickAstleyYT';
const REQUEST = { query: URL_OK, requestedBy: '42' };
const PLAYLIST_ID = 'PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI';
const PLAYLIST_URL = `https://www.youtube.com/playlist?list=${PLAYLIST_ID}`;

describe(parseYouTubePlaylistUrl, () => {
  it.each([
    PLAYLIST_URL,
    `  https://youtube.com/playlist?list=${PLAYLIST_ID}&si=abc  `,
    `https://m.youtube.com/playlist?list=${PLAYLIST_ID}`,
    'https://www.youtube.com/playlist?list=OLAK5uy_kXyz0123456789abcdefghijklmnopq',
  ])('accepts %s', (url) => {
    expect(parseYouTubePlaylistUrl(url)).toBe(URL.parse(url.trim())?.searchParams.get('list'));
  });

  it.each([
    [
      'a watch link naming a playlist',
      `https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=${PLAYLIST_ID}`,
    ],
    ['a mix', 'https://www.youtube.com/playlist?list=RDdQw4w9WgXcQ'],
    ['the watch later list', 'https://www.youtube.com/playlist?list=WL'],
    ['a malformed ID', 'https://www.youtube.com/playlist?list=short'],
    ['no ID', 'https://www.youtube.com/playlist'],
    // eslint-disable-next-line unicorn/prefer-https -- rejecting plain HTTP is the behavior under test
    ['http scheme', `http://www.youtube.com/playlist?list=${PLAYLIST_ID}`],
    ['unsupported host', `https://music.youtube.com/playlist?list=${PLAYLIST_ID}`],
    ['not a URL', 'road trip'],
  ])('ignores %s', (_, url) => {
    expect(parseYouTubePlaylistUrl(url)).toBeUndefined();
  });
});

describe(parseYouTubeVideoUrl, () => {
  it.each([
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://youtube.com/watch?v=dQw4w9WgXcQ&t=30',
    'https://m.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://youtu.be/dQw4w9WgXcQ?si=abc',
    'https://WWW.YouTube.com/watch?v=dQw4w9WgXcQ',
    '  https://www.youtube.com/shorts/dQw4w9WgXcQ  ',
  ])('accepts %s', (url) => {
    expect(parseYouTubeVideoUrl(url)).toBe('dQw4w9WgXcQ');
  });

  it.each([
    ['empty input', ''],
    ['not a URL', 'never gonna give you up'],
    // eslint-disable-next-line unicorn/prefer-https -- rejecting plain HTTP is the behavior under test
    ['http scheme', 'http://www.youtube.com/watch?v=dQw4w9WgXcQ'],
    ['unsupported host', 'https://music.youtube.com/watch?v=dQw4w9WgXcQ'],
    ['look-alike host', 'https://youtube.com.example.org/watch?v=dQw4w9WgXcQ'],
    ['other site', 'https://vimeo.com/123456'],
    ['playlist URL', 'https://www.youtube.com/playlist?list=PL1234567890'],
    ['missing video ID', 'https://youtu.be/'],
    ['malformed video ID', 'https://www.youtube.com/watch?v=short'],
  ])('rejects %s', (_, url) => {
    expect(() => parseYouTubeVideoUrl(url)).toThrow(InvalidTrackUrlError);
  });
});

describe(selectAudioFormat, () => {
  it('prefers audio-only, then Opus, then bitrate', () => {
    const muxed = makeFormat({ audioBitrate: 320, audioCodec: 'mp4a', hasVideo: true, itag: 18 });
    const aac = makeFormat({ audioBitrate: 256, audioCodec: 'mp4a.40.2', itag: 140 });
    const opusLow = makeFormat({ audioBitrate: 64, itag: 250 });
    const opusHigh = makeFormat({ audioBitrate: 160, itag: 251 });

    expect(selectAudioFormat([muxed, aac, opusLow, opusHigh]).itag).toBe(251);
    expect(selectAudioFormat([muxed, aac]).itag).toBe(140);
    expect(selectAudioFormat([muxed]).itag).toBe(18);
  });

  it('ignores formats without audio and DRM formats', () => {
    const formats = [
      makeFormat({ audioCodec: undefined, hasAudio: false, hasVideo: true, itag: 137 }),
      makeFormat({ isDrm: true, itag: 251 }),
    ];

    expect(() => selectAudioFormat(formats)).toThrow(NoAudioFormatError);
    expect(() => selectAudioFormat([])).toThrow(NoAudioFormatError);
  });

  it('treats an unknown bitrate as the lowest', () => {
    const unknown = makeFormat({ audioBitrate: undefined, itag: 1 });
    const known = makeFormat({ audioBitrate: 48, itag: 2 });

    expect(selectAudioFormat([unknown, known]).itag).toBe(2);
  });
});

describe(YouTubeTrackResolver, () => {
  let client: FakeYouTubeClient;
  let resolver: YouTubeTrackResolver;

  beforeEach(() => {
    client = new FakeYouTubeClient();
    resolver = new YouTubeTrackResolver(client);
  });

  function list(query: string, playlistLimit = 100) {
    return resolver.resolve(
      { playlistLimit, query, requestedBy: '42' },
      new AbortController().signal,
    );
  }

  function search(query: string, signal = new AbortController().signal) {
    return resolver.resolve({ query, requestedBy: '42' }, signal);
  }

  it('normalizes metadata into a track', async () => {
    const { track } = await resolver.resolve(
      { query: 'https://youtu.be/dQw4w9WgXcQ?t=3', requestedBy: '42' },
      AbortSignal.timeout(1000),
    );

    expect(track).toEqual({
      artist: { name: 'Rick Astley', url: 'https://www.youtube.com/@RickAstleyYT' },
      artworkUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg',
      chapters: [],
      durationMs: 213_000,
      id: 'dQw4w9WgXcQ',
      requestedBy: '42',
      title: 'Never Gonna Give You Up',
      url: URL_OK,
    });
    expect(client.infoCalls[0]?.video).toBe('dQw4w9WgXcQ');
  });

  it('offers no alternatives for a link', async () => {
    const { alternatives } = await resolver.resolve(REQUEST, new AbortController().signal);

    expect(alternatives).toEqual([]);
  });

  it.each([
    ['drops the Topic suffix', { name: 'Rick Astley - Topic' }, 'Rick Astley', URL_CHANNEL],
    [
      'upgrades an http link',
      { url: URL_CHANNEL.replace(/^https:/u, 'http:') },
      'Rick Astley',
      URL_CHANNEL,
    ],
    ['keeps an artist without a link', { url: '' }, 'Rick Astley', undefined],
  ])('%s of the channel', async (_, author, name, url) => {
    client.getInfoImpl = () => Promise.resolve(makeVideoInfo({ author }));

    const { track } = await resolver.resolve(REQUEST, new AbortController().signal);

    expect(track.artist).toEqual({ name, url });
  });

  it('leaves out a channel without a name', async () => {
    client.getInfoImpl = () => Promise.resolve(makeVideoInfo({ author: { name: ' - Topic' } }));

    const { track } = await resolver.resolve(REQUEST, new AbortController().signal);

    expect(track.artist).toBeUndefined();
  });

  it('refuses an invalid URL at once without calling YouTube', () => {
    expect(() =>
      resolver.resolve(
        { query: 'https://example.com', requestedBy: '42' },
        new AbortController().signal,
      ),
    ).toThrow(InvalidTrackUrlError);
    expect(client.infoCalls).toHaveLength(0);
  });

  it('tolerates missing thumbnails, title and duration', async () => {
    client.getInfoImpl = () =>
      Promise.resolve(
        makeVideoInfo({
          lengthSeconds: NaN,
          thumbnails: [{ height: 1, url: '//broken', width: 1 }],
          title: '  ',
        }),
      );

    const { track } = await resolver.resolve(REQUEST, new AbortController().signal);

    expect(track.artworkUrl).toBeUndefined();
    expect(track.title).toBe('YouTube video dQw4w9WgXcQ');
    expect(track.durationMs).toBe(0);
  });

  it('reads the chapters the description lists', async () => {
    const description = 'Tracklist:\n0:00 Intro\n1:00 Harbor Lights\n2:30 Outro';
    client.getInfoImpl = () => Promise.resolve(makeVideoInfo({ description }));

    const { track } = await resolver.resolve(REQUEST, new AbortController().signal);

    expect(track.chapters).toEqual([
      { startMs: 0, title: 'Intro' },
      { startMs: 60_000, title: 'Harbor Lights' },
      { startMs: 150_000, title: 'Outro' },
    ]);
  });

  it('rejects videos without an audio format', async () => {
    client.getInfoImpl = () => Promise.resolve(makeVideoInfo({ formats: [] }));

    await expect(resolver.resolve(REQUEST, new AbortController().signal)).rejects.toThrow(
      NoAudioFormatError,
    );
  });

  it.each([
    [YtdlErrorCode.NOT_FOUND, TrackUnavailableError],
    [YtdlErrorCode.PRIVATE, TrackUnavailableError],
    [YtdlErrorCode.AGE_RESTRICTED, TrackUnavailableError],
    [YtdlErrorCode.REGION_BLOCKED, TrackUnavailableError],
    [YtdlErrorCode.NO_FORMAT, NoAudioFormatError],
    [YtdlErrorCode.INVALID_URL, InvalidTrackUrlError],
    [YtdlErrorCode.BOT_CHECK, TrackResolutionError],
    [YtdlErrorCode.RATE_LIMITED, TrackResolutionError],
    [YtdlErrorCode.REQUEST_FAILED, TrackResolutionError],
  ])('maps %s to %o', async (code, expected) => {
    const cause = new YtdlError(code, 'upstream');
    client.getInfoImpl = () => Promise.reject(cause);

    const error: unknown = await resolver
      .resolve(REQUEST, new AbortController().signal)
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(expected);
    expect((error as Error).cause).toBe(cause);
  });

  it.each([
    [YtdlErrorCode.AGE_RESTRICTED, 'age-restricted'],
    [YtdlErrorCode.MEMBERS_ONLY, 'members-only'],
    [YtdlErrorCode.NOT_FOUND, 'not-found'],
    [YtdlErrorCode.NOT_STARTED, 'not-started'],
    [YtdlErrorCode.PREMIUM_ONLY, 'premium-only'],
    [YtdlErrorCode.PRIVATE, 'private'],
    [YtdlErrorCode.REGION_BLOCKED, 'region-blocked'],
  ] as const)('says a video is unavailable as %s with the reason %s', async (code, reason) => {
    client.getInfoImpl = () => Promise.reject(new YtdlError(code, 'upstream'));

    await expect(resolver.resolve(REQUEST, new AbortController().signal)).rejects.toMatchObject({
      name: TrackUnavailableError.name,
      reason,
    });
  });

  it.each([YtdlErrorCode.BOT_CHECK, YtdlErrorCode.AGE_RESTRICTED])(
    'reports a rejected cookie behind %s',
    async (code) => {
      const cause = new YtdlError(code, 'upstream', {
        attempts: [
          { client: 'visionos', code, reason: 'refused', signedIn: false, step: 'playability' },
          {
            client: 'tv',
            code: YtdlErrorCode.AUTH_FAILED,
            reason: 'treated as logged out',
            signedIn: true,
            step: 'playability',
          },
        ],
      });
      client.getInfoImpl = () => Promise.reject(cause);

      const error: unknown = await resolver
        .resolve(REQUEST, new AbortController().signal)
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(TrackResolutionError);
      expect((error as Error).message).toBe('Track resolution failed: AUTH_FAILED');
      expect((error as Error).cause).toBe(cause);
    },
  );

  it('wraps unexpected REQUEST failures', async () => {
    const cause = new TypeError('fetch failed');
    client.getInfoImpl = () => Promise.reject(cause);

    await expect(resolver.resolve(REQUEST, new AbortController().signal)).rejects.toMatchObject({
      cause,
      name: 'TrackResolutionError',
    });
  });

  it('propagates cancellation with the abort reason', async () => {
    const controller = new AbortController();
    const reason = new Error('stopped');
    client.getInfoImpl = (_, options) =>
      new Promise((_resolve, reject) => {
        options?.signal?.addEventListener('abort', () => {
          reject(new Error('aborted by client'));
        });
      });

    const pending = resolver.resolve(REQUEST, controller.signal);
    controller.abort(reason);

    await expect(pending).rejects.toBe(reason);
    expect(client.infoCalls[0]?.options?.signal?.aborted).toBe(true);
  });

  it('gives up on a lookup that exceeds the deadline', async () => {
    resolver = new YouTubeTrackResolver(client, { timeoutMs: 20 });
    client.getInfoImpl = (_, options) =>
      new Promise((_resolve, reject) => {
        options?.signal?.addEventListener('abort', () => {
          reject(new Error('aborted by client'));
        });
      });

    await expect(resolver.resolve(REQUEST, new AbortController().signal)).rejects.toMatchObject({
      name: 'TrackResolutionError',
      reason: 'timed out',
    });
  });

  it('opens a stream of the selected format on demand', async () => {
    const formats = [makeFormat({ audioCodec: 'mp4a', itag: 140 }), makeFormat({ itag: 251 })];
    client.getInfoImpl = () => Promise.resolve(makeVideoInfo({ formats }));
    const { source } = await resolver.resolve(REQUEST, new AbortController().signal);

    expect(client.downloads).toHaveLength(0);

    const streamController = new AbortController();
    const stream = source.open(streamController.signal);

    expect(client.downloads[0]?.options).toMatchObject({
      format: { itag: 251 },
      highWaterMark: READ_AHEAD_BYTES,
      signal: streamController.signal,
    });
    streamController.abort();
    expect(stream.destroyed).toBe(true);
  });

  it('opens the stream at a position, leaving the start to the stream', async () => {
    const { source } = await resolver.resolve(REQUEST, new AbortController().signal);

    source.open(new AbortController().signal, 0);
    source.open(new AbortController().signal, 83_000);

    expect(client.downloads[0]?.options).not.toHaveProperty('startTimeMs');
    expect(client.downloads[1]?.options).toMatchObject({ startTimeMs: 83_000 });
  });

  it.each<[string, Partial<VideoFormat>, boolean]>([
    ['stereo Opus', { audioChannels: 2, audioCodec: 'opus' }, true],
    ['Opus of unlisted channels', { audioCodec: 'opus' }, true],
    ['mono Opus', { audioChannels: 1, audioCodec: 'opus' }, false],
    ['AAC', { audioChannels: 2, audioCodec: 'mp4a.40.2' }, false],
  ])('marks %s as playable without encoding', async (_, format, opus) => {
    const formats = [makeFormat({ ...format, itag: 251 })];
    client.getInfoImpl = () => Promise.resolve(makeVideoInfo({ formats }));

    const { source } = await resolver.resolve(REQUEST, new AbortController().signal);

    expect(source.opus).toBe(opus);
  });

  it('opens an independent stream per call', async () => {
    const { source } = await resolver.resolve(REQUEST, new AbortController().signal);

    const first = source.open(new AbortController().signal);
    const second = source.open(new AbortController().signal);

    expect(first).not.toBe(second);
    expect(client.downloads).toHaveLength(2);
  });

  describe('playlists', () => {
    it("lists a playlist's videos as tracks, without looking any of them up", async () => {
      client.getPlaylistImpl = () =>
        Promise.resolve(
          makePlaylistInfo({
            videos: [
              makeVideoSummary({
                author: {
                  badges: [],
                  id: undefined,
                  name: 'Daft Punk - Topic',
                  thumbnails: [],
                  // eslint-disable-next-line unicorn/prefer-https -- upgrading a plain HTTP channel link is the behavior under test
                  url: 'http://www.youtube.com/channel/UC1',
                  verified: false,
                },
                id: 'aaaaaaaaaaa',
                lengthSeconds: 321,
                thumbnails: [{ height: 360, url: 'https://i.ytimg.com/vi/a/hq.jpg', width: 480 }],
                title: '  One More Time  ',
              }),
              makeVideoSummary({ id: 'bbbbbbbbbbb', isLive: true, lengthSeconds: undefined }),
            ],
          }),
        );

      await expect(list(`${PLAYLIST_URL}&si=abc`)).resolves.toEqual({
        title: 'Road trip',
        tracks: [
          makeTrack({
            artist: { name: 'Daft Punk', url: 'https://www.youtube.com/channel/UC1' },
            artworkUrl: 'https://i.ytimg.com/vi/a/hq.jpg',
            durationMs: 321_000,
            id: 'aaaaaaaaaaa',
            requestedBy: '42',
            title: 'One More Time',
          }),
          makeTrack({
            artist: { name: 'Rick Astley', url: undefined },
            artworkUrl: undefined,
            durationMs: 0,
            id: 'bbbbbbbbbbb',
            requestedBy: '42',
            title: 'Never Gonna Give You Up',
          }),
        ],
        truncated: false,
        url: PLAYLIST_URL,
      });
      expect(client.playlistCalls).toHaveLength(1);
      expect(client.playlistCalls[0]).toMatchObject({
        options: { limit: 100 },
        playlist: PLAYLIST_ID,
      });
      expect(client.playlistCalls[0]?.options?.signal).toBeInstanceOf(AbortSignal);
      expect(client.infoCalls).toHaveLength(0);
    });

    it('accepts a playlist link without its scheme', async () => {
      client.getPlaylistImpl = () => Promise.resolve(makePlaylistInfo());

      await list(`youtube.com/playlist?list=${PLAYLIST_ID}`);

      expect(client.playlistCalls[0]?.playlist).toBe(PLAYLIST_ID);
    });

    it('leaves out premieres that have not started', async () => {
      client.getPlaylistImpl = () =>
        Promise.resolve(
          makePlaylistInfo({
            videos: [
              makeVideoSummary({ id: 'aaaaaaaaaaa', isUpcoming: true }),
              makeVideoSummary({ id: 'bbbbbbbbbbb' }),
            ],
          }),
        );

      const { tracks } = (await list(PLAYLIST_URL)) as ResolvedPlaylist;

      expect(tracks.map(({ id }) => id)).toEqual(['bbbbbbbbbbb']);
    });

    it.each([
      ['more videos than the limit', 2, 5, true],
      ['as many videos as the limit', 2, 2, false],
      ['no count', 2, undefined, false],
      ['fewer playable videos than the limit', 3, 5, false],
    ])(
      'tells whether it holds more videos than were listed: %s',
      async (_, limit, count, truncated) => {
        client.getPlaylistImpl = () => Promise.resolve(makePlaylistInfo({ videoCount: count }));

        await expect(list(PLAYLIST_URL, limit)).resolves.toMatchObject({ truncated });
        expect(client.playlistCalls[0]?.options?.limit).toBe(limit);
      },
    );

    it('names a playlist without a title', async () => {
      client.getPlaylistImpl = () => Promise.resolve(makePlaylistInfo({ title: '  ' }));

      await expect(list(PLAYLIST_URL)).resolves.toMatchObject({ title: 'YouTube playlist' });
    });

    it('refuses a playlist without playable videos', async () => {
      client.getPlaylistImpl = () =>
        Promise.resolve(makePlaylistInfo({ videos: [makeVideoSummary({ isUpcoming: true })] }));

      await expect(list(PLAYLIST_URL)).rejects.toBeInstanceOf(EmptyPlaylistError);
    });

    it('refuses a playlist link when the request lists no playlist', () => {
      expect(() =>
        resolver.resolve({ query: PLAYLIST_URL, requestedBy: '42' }, new AbortController().signal),
      ).toThrow(InvalidTrackUrlError);
      expect(client.playlistCalls).toHaveLength(0);
    });

    it('plays the video of a watch link that names a playlist', async () => {
      await list(`${URL_OK}&list=${PLAYLIST_ID}`);

      expect(client.infoCalls.map(({ video }) => video)).toEqual(['dQw4w9WgXcQ']);
      expect(client.playlistCalls).toHaveLength(0);
    });

    it.each([
      ['a mix', 'https://www.youtube.com/playlist?list=RDdQw4w9WgXcQ'],
      ['the watch later list', 'https://www.youtube.com/playlist?list=WL'],
    ])('refuses %s', (_, url) => {
      expect(() => list(url)).toThrow(InvalidTrackUrlError);
      expect(client.playlistCalls).toHaveLength(0);
    });

    it('maps a failed playlist request like a failed lookup', async () => {
      const cause = new YtdlError(YtdlErrorCode.PRIVATE, 'private');
      client.getPlaylistImpl = () => Promise.reject(cause);

      await expect(list(PLAYLIST_URL)).rejects.toMatchObject({
        cause,
        name: 'TrackUnavailableError',
      });
    });

    it('gives up on a playlist request that exceeds the deadline', async () => {
      resolver = new YouTubeTrackResolver(client, { timeoutMs: 20 });
      client.getPlaylistImpl = (_, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => {
            reject(new Error('aborted by client'));
          });
        });

      await expect(list(PLAYLIST_URL)).rejects.toMatchObject({
        name: 'TrackResolutionError',
        reason: 'timed out',
      });
    });
  });

  describe('search', () => {
    it('plays the first video found for search terms', async () => {
      client.getInfoImpl = (video) => Promise.resolve(makeVideoInfo({ id: video }));
      client.searchImpl = () =>
        Promise.resolve([makeVideoSummary({ id: 'bbbbbbbbbbb' }), makeVideoSummary()]);

      const { track } = await search('  never gonna give you up ');

      expect(client.searchCalls.map(({ query }) => query)).toEqual(['never gonna give you up']);
      expect(client.searchCalls[0]?.options).toMatchObject({ limit: 5, type: SearchType.Video });
      expect(client.infoCalls.map(({ video }) => video)).toEqual(['bbbbbbbbbbb']);
      expect(track).toMatchObject({
        id: 'bbbbbbbbbbb',
        url: 'https://www.youtube.com/watch?v=bbbbbbbbbbb',
      });
    });

    it('offers the other playable results as alternatives, best first', async () => {
      client.searchImpl = () =>
        Promise.resolve([
          makeVideoSummary({ id: 'aaaaaaaaaaa', isUpcoming: true }),
          makeVideoSummary({ id: 'bbbbbbbbbbb' }),
          makeVideoSummary({
            author: { ...makeVideoSummary().author, name: 'Rick Astley - Topic' },
            id: 'ccccccccccc',
            lengthSeconds: 212.6,
            title: ' Never Gonna Give You Up (Remastered) ',
          }),
          makeVideoSummary({ id: 'bbbbbbbbbbb' }),
          makeVideoSummary({
            author: { ...makeVideoSummary().author, name: undefined },
            id: 'ddddddddddd',
            isLive: true,
            lengthSeconds: undefined,
            title: ' ',
          }),
        ]);

      const { alternatives } = await search('never gonna give you up');

      expect(alternatives).toEqual([
        {
          artist: 'Rick Astley',
          durationMs: 212_600,
          title: 'Never Gonna Give You Up (Remastered)',
          url: 'https://www.youtube.com/watch?v=ccccccccccc',
        },
        {
          artist: undefined,
          durationMs: 0,
          title: 'YouTube video ddddddddddd',
          url: 'https://www.youtube.com/watch?v=ddddddddddd',
        },
      ]);
    });

    it('skips premieres that have not started', async () => {
      client.searchImpl = () =>
        Promise.resolve([
          makeVideoSummary({ id: 'aaaaaaaaaaa', isUpcoming: true }),
          makeVideoSummary({ id: 'bbbbbbbbbbb' }),
        ]);

      await search('premiere');

      expect(client.infoCalls.map(({ video }) => video)).toEqual(['bbbbbbbbbbb']);
    });

    it.each([
      ['no results', []],
      ['only premieres', [makeVideoSummary({ isUpcoming: true })]],
    ])('reports a search with %s as not found', async (_, results) => {
      client.searchImpl = () => Promise.resolve(results);

      await expect(search('nothing')).rejects.toThrow(TrackNotFoundError);
      expect(client.infoCalls).toHaveLength(0);
    });

    it('refuses blank search terms at once without calling YouTube', () => {
      expect(() => search(' '.repeat(3))).toThrow(TrackNotFoundError);
      expect(client.searchCalls).toHaveLength(0);
    });

    it.each(['youtu.be/dQw4w9WgXcQ', 'www.youtube.com/watch?v=dQw4w9WgXcQ'])(
      'reads %s as a link',
      async (query) => {
        await search(query);

        expect(client.searchCalls).toHaveLength(0);
        expect(client.infoCalls.map(({ video }) => video)).toEqual(['dQw4w9WgXcQ']);
      },
    );

    it.each(['Artist: Song', 'youtube.com rewind', 'AC/DC'])(
      'reads %s as search terms',
      async (query) => {
        await search(query);

        expect(client.searchCalls.map((call) => call.query)).toEqual([query]);
      },
    );

    it('maps a failed search like a failed lookup', async () => {
      const cause = new YtdlError(YtdlErrorCode.RATE_LIMITED, 'upstream');
      client.searchImpl = () => Promise.reject(cause);

      await expect(search('song')).rejects.toMatchObject({
        cause,
        name: 'TrackResolutionError',
      });
    });

    it('spends one deadline on the search and the lookup', async () => {
      resolver = new YouTubeTrackResolver(client, { timeoutMs: 40 });
      client.searchImpl = () =>
        new Promise((resolve) =>
          setTimeout(() => {
            resolve([makeVideoSummary()]);
          }, 30),
        );
      client.getInfoImpl = (_, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => {
            reject(new Error('aborted by client'));
          });
        });

      const started = performance.now();
      await expect(search('song')).rejects.toMatchObject({ reason: 'timed out' });
      expect(performance.now() - started).toBeLessThan(200);
      expect(client.infoCalls[0]?.options?.signal).toBe(client.searchCalls[0]?.options.signal);
    });

    it('propagates cancellation during the search', async () => {
      const controller = new AbortController();
      const reason = new Error('stopped');
      client.searchImpl = (_, options) =>
        new Promise((_resolve, reject) => {
          options.signal?.addEventListener('abort', () => {
            reject(new Error('aborted by client'));
          });
        });

      const pending = search('song', controller.signal);
      controller.abort(reason);

      await expect(pending).rejects.toBe(reason);
      expect(client.infoCalls).toHaveLength(0);
    });
  });

  describe('findLink', () => {
    it.each([
      ['in a sentence', `try ${URL_OK} tonight`, URL_OK],
      [
        'followed by punctuation',
        'https://youtu.be/dQw4w9WgXcQ?si=abc!',
        'https://youtu.be/dQw4w9WgXcQ?si=abc',
      ],
      [
        'in a Markdown link',
        '[this one](https://youtu.be/dQw4w9WgXcQ)',
        'https://youtu.be/dQw4w9WgXcQ',
      ],
      ['without its preview', `<${URL_OK}>`, URL_OK],
      ['as a spoiler', `||${URL_OK}||`, URL_OK],
      ['in bold', `**${URL_OK}**`, URL_OK],
      ['to a playlist', `the whole album: ${PLAYLIST_URL}`, PLAYLIST_URL],
    ])('finds a link %s', (_, text, link) => {
      expect(resolver.findLink(text)).toBe(link);
    });

    it('skips links it cannot queue for the first it can', () => {
      const text = [
        'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT',
        'https://music.youtube.com/watch?v=dQw4w9WgXcQ',
        URL_CHANNEL,
        'https://youtu.be/dQw4w9WgXcQ',
        PLAYLIST_URL,
      ].join(' ');

      expect(resolver.findLink(text)).toBe('https://youtu.be/dQw4w9WgXcQ');
    });

    it.each([
      ['no link', 'never gonna give you up'],
      ['a link without a scheme', 'youtu.be/dQw4w9WgXcQ'],
      // eslint-disable-next-line unicorn/prefer-https -- ignoring plain HTTP is the behavior under test
      ['a plain HTTP link', 'http://www.youtube.com/watch?v=dQw4w9WgXcQ'],
      ['a channel', URL_CHANNEL],
      ['a mix', 'https://www.youtube.com/playlist?list=RDdQw4w9WgXcQ'],
    ])('finds nothing in %s', (_, text) => {
      expect(resolver.findLink(text)).toBeUndefined();
    });
  });

  describe('complete', () => {
    it("asks YouTube's search box for the trimmed text", async () => {
      client.getSuggestionsImpl = () => Promise.resolve(['never gonna give you up']);
      const signal = new AbortController().signal;

      await expect(resolver.complete('  never gonna ', signal)).resolves.toEqual([
        'never gonna give you up',
      ]);
      expect(client.suggestionCalls).toEqual([{ options: { signal }, query: 'never gonna' }]);
    });

    it.each([
      '',
      ' '.repeat(3),
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'youtu.be/dQw4w9WgXcQ',
    ])('completes nothing for %j without a request', async (query) => {
      await expect(resolver.complete(query, new AbortController().signal)).resolves.toEqual([]);
      expect(client.suggestionCalls).toHaveLength(0);
    });

    it('maps a failed request like a failed lookup', async () => {
      const cause = new YtdlError(YtdlErrorCode.REQUEST_FAILED, 'upstream');
      client.getSuggestionsImpl = () => Promise.reject(cause);

      await expect(resolver.complete('queen', new AbortController().signal)).rejects.toMatchObject({
        cause,
        name: 'TrackResolutionError',
        reason: YtdlErrorCode.REQUEST_FAILED,
      });
    });

    it('reports a cancelled request as timed out', async () => {
      const controller = new AbortController();
      client.getSuggestionsImpl = () => {
        controller.abort();
        return Promise.reject(new Error('aborted by client'));
      };

      await expect(resolver.complete('queen', controller.signal)).rejects.toMatchObject({
        name: 'TrackResolutionError',
        reason: 'timed out',
      });
    });
  });

  describe('suggest', () => {
    const track = makeTrack({ id: 'dQw4w9WgXcQ' });

    it('suggests the YouTube Music radio of the track, without premieres', async () => {
      client.getRelatedImpl = () =>
        Promise.resolve([
          makeVideoSummary({
            author: { ...makeVideoSummary().author, name: 'Rick Astley - Topic' },
            id: 'aaaaaaaaaaa',
            lengthSeconds: 199,
            title: ' Together Forever ',
          }),
          makeVideoSummary({ id: 'bbbbbbbbbbb', isUpcoming: true }),
          makeVideoSummary({ id: 'dQw4w9WgXcQ' }),
          makeVideoSummary({ id: 'ccccccccccc', lengthSeconds: 240, title: 'Take On Me' }),
        ]);

      await expect(resolver.suggest(track)).resolves.toEqual([
        {
          artist: 'Rick Astley',
          durationMs: 199_000,
          title: 'Together Forever',
          url: 'https://www.youtube.com/watch?v=aaaaaaaaaaa',
        },
        {
          artist: 'Rick Astley',
          durationMs: 240_000,
          title: 'Take On Me',
          url: 'https://www.youtube.com/watch?v=ccccccccccc',
        },
      ]);
      expect(client.relatedCalls.map(({ video }) => video)).toEqual(['dQw4w9WgXcQ']);
      expect(client.relatedCalls[0]?.options?.music).toBe(true);
      expect(client.relatedCalls[0]?.options?.signal?.aborted).toBe(false);
      expect(client.infoCalls).toHaveLength(0);
      expect(client.searchCalls).toHaveLength(0);
    });

    it('maps a failed radio request like a failed lookup', async () => {
      const cause = new YtdlError(YtdlErrorCode.RATE_LIMITED, 'upstream');
      client.getRelatedImpl = () => Promise.reject(cause);

      await expect(resolver.suggest(track)).rejects.toMatchObject({
        cause,
        name: 'TrackResolutionError',
        reason: YtdlErrorCode.RATE_LIMITED,
      });
    });

    it('gives up on a radio request that exceeds the deadline', async () => {
      resolver = new YouTubeTrackResolver(client, { timeoutMs: 20 });
      client.getRelatedImpl = (_, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => {
            reject(new Error('aborted by client'));
          });
        });

      await expect(resolver.suggest(track)).rejects.toMatchObject({
        name: 'TrackResolutionError',
        reason: 'timed out',
      });
    });
  });
});
