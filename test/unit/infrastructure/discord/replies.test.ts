import { describe, expect, it } from 'vitest';

import type { NowPlaying } from '../../../../src/application/music/GuildPlayer.ts';
import {
  errorEmbed,
  formatDuration,
  formatPosition,
  formatProgress,
  formatSpan,
  nowPlayingEmbed,
  nowPlayingProgressEmbed,
  parsePosition,
  playlistEmbed,
  queuedEmbed,
  queueEmbed,
  queuePages,
  standardEmbed,
  trackLink,
  withdrawnEmbed,
} from '../../../../src/infrastructure/discord/replies.ts';
import { makeTrack } from '../../../fixtures/tracks.ts';

const NOW = new Date('2026-11-14T12:00:00.000Z');
const BOT = { avatarUrl: 'https://cdn.discordapp.com/avatars/1/a.png', username: 'Saturn' };
const PLAYLIST = {
  complete: true,
  count: 12,
  title: 'Road [trip]',
  url: 'https://www.youtube.com/playlist?list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI',
};

describe('embeds', () => {
  it('builds the standard embed', () => {
    expect(standardEmbed(BOT, 'Hello', NOW)).toEqual({
      author: { icon_url: BOT.avatarUrl, name: 'Saturn' },
      color: 0x6e_76_e5,
      description: 'Hello',
      footer: { text: 'From space' },
      timestamp: '2026-11-14T12:00:00.000Z',
    });
  });

  it('builds the error embed', () => {
    expect(errorEmbed({ avatarUrl: undefined, username: 'Saturn' }, 'Nope', NOW)).toEqual({
      author: { name: '❌ Oops, a wild error appeared! 😱' },
      color: 0xfb_36_40,
      description: 'Nope',
      footer: { text: 'Please try again later' },
      timestamp: '2026-11-14T12:00:00.000Z',
    });
  });

  it('builds the now playing embed', () => {
    const track = makeTrack({ durationMs: 213_000, requestedBy: '42' });

    expect(nowPlayingEmbed(track)).toEqual({
      author: {
        icon_url:
          'https://github.com/larahfelipe/saturn/blob/04d648edc74dcac7089d665e297b68c767b6ada3/src/assets/cd.gif?raw=true',
        name: 'Now playing',
      },
      color: 0x1e_d7_60,
      description: 'Requested by <@42> Enjoy!',
      footer: { text: 'Duration: 3:33' },
      thumbnail: { url: track.artworkUrl },
      title: track.title,
      url: track.url,
    });
  });

  it('builds the now playing embed with progress', () => {
    const track = makeTrack({ durationMs: 200_000, requestedBy: '42' });

    expect(
      nowPlayingProgressEmbed({
        autoplay: false,
        autoplayed: false,
        channelId: undefined,
        elapsedMs: 50_000,
        hasPrevious: false,
        loop: 'off',
        paused: true,
        track,
      }),
    ).toEqual({
      author: {
        icon_url:
          'https://github.com/larahfelipe/saturn/blob/04d648edc74dcac7089d665e297b68c767b6ada3/src/assets/cd.gif?raw=true',
        name: 'Paused',
      },
      color: 0x1e_d7_60,
      description: 'Requested by <@42>',
      footer: { text: '━━━━━●────────────── 0:50 / 3:20' },
      thumbnail: { url: track.artworkUrl },
      title: track.title,
      url: track.url,
    });
  });

  it.each([
    ['track', '━━━━━●────────────── 0:50 / 3:20 · 🔂 Looping this song'],
    ['queue', '━━━━━●────────────── 0:50 / 3:20 · 🔁 Looping the queue'],
  ] as const)('shows a %s loop under the progress', (loop, text) => {
    const track = makeTrack({ durationMs: 200_000 });
    const current = {
      autoplay: false,
      autoplayed: false,
      channelId: undefined,
      elapsedMs: 50_000,
      hasPrevious: false,
      loop,
      paused: false,
      track,
    };

    expect(nowPlayingProgressEmbed(current).footer).toEqual({ text });
  });

  it('builds the queued embed without artwork when the track has none', () => {
    const track = makeTrack({ artworkUrl: undefined, durationMs: 61_000, requestedBy: '42' });

    expect(queuedEmbed(track, 3, undefined, NOW)).toEqual({
      author: { name: 'Queued' },
      color: 0xff_b3_19,
      description: 'Added to the queue by <@42> at position 3',
      footer: { text: 'Duration: 1:01' },
      timestamp: '2026-11-14T12:00:00.000Z',
      title: track.title,
      url: track.url,
    });
  });

  it.each([
    [0, 'Starts in less than a minute'],
    [59_999, 'Starts in less than a minute'],
    [60_000, 'Starts in about 1 minute'],
    [540_000, 'Starts in about 9 minutes'],
    [3_900_000, 'Starts in about 1 hour 5 minutes'],
  ])('tells when a song queued %ims before its turn starts', (startsInMs, line) => {
    const track = makeTrack({ requestedBy: '42' });

    expect(queuedEmbed(track, 2, startsInMs, NOW).description).toBe(
      `Added to the queue by <@42> at position 2\n${line}`,
    );
  });
});

describe(playlistEmbed, () => {
  const first = makeTrack({ requestedBy: '42' });
  const link = String.raw`[Road \[trip\]](${PLAYLIST.url})`;

  it('says how many songs of the playlist were queued, and by whom', () => {
    expect(playlistEmbed(first, PLAYLIST, undefined, NOW)).toEqual({
      author: { name: 'Queued playlist' },
      color: 0xff_b3_19,
      description: `<@42> added 12 songs from ${link}`,
      thumbnail: { url: first.artworkUrl },
      timestamp: '2026-11-14T12:00:00.000Z',
    });
  });

  it('says when only the first songs fit in the queue', () => {
    expect(playlistEmbed(first, { ...PLAYLIST, complete: false, count: 1 }).description).toBe(
      `<@42> added the first 1 song from ${link}, as many as the queue has room for`,
    );
  });

  it('tells where the first song is and when it starts while something plays', () => {
    expect(playlistEmbed(first, PLAYLIST, { position: 3, startsInMs: 540_000 }).description).toBe(
      `<@42> added 12 songs from ${link}\nThe first one is at position 3\nStarts in about 9 minutes`,
    );
    expect(playlistEmbed(first, PLAYLIST, { position: 3, startsInMs: undefined }).description).toBe(
      `<@42> added 12 songs from ${link}\nThe first one is at position 3`,
    );
  });

  it('leaves out the thumbnail of a song without artwork', () => {
    expect(playlistEmbed(makeTrack({ artworkUrl: undefined }), PLAYLIST)).not.toHaveProperty(
      'thumbnail',
    );
  });
});

describe(withdrawnEmbed, () => {
  const track = makeTrack({ requestedBy: '42', title: 'Neon Harbor' });

  it('says who removed a queued song', () => {
    expect(withdrawnEmbed(BOT, { playing: false, track }, NOW)).toEqual(
      standardEmbed(BOT, `<@42> removed [Neon Harbor](${track.url}) from the queue`, NOW),
    );
  });

  it('says who skipped and removed a song that was playing', () => {
    expect(withdrawnEmbed(BOT, { playing: true, track }, NOW).description).toBe(
      `<@42> skipped [Neon Harbor](${track.url}) and removed it from the queue`,
    );
  });
});

describe('queue embed', () => {
  const current: NowPlaying = {
    autoplay: false,
    autoplayed: false,
    channelId: 'voice-1',
    elapsedMs: 61_000,
    hasPrevious: false,
    loop: 'off',
    paused: false,
    track: makeTrack({ durationMs: 213_000, id: 'current0000', requestedBy: '42' }),
  };

  function tracks(count: number) {
    return Array.from({ length: count }, (_, index) =>
      makeTrack({
        durationMs: 60_000,
        id: `track${String(index + 1).padStart(6, '0')}`,
        requestedBy: '7',
      }),
    );
  }

  it('lists the current song and one page of the queue', () => {
    const embed = queueEmbed(BOT, current, tracks(2), 1, NOW);

    expect(embed).toEqual({
      author: { icon_url: BOT.avatarUrl, name: 'Saturn' },
      color: 0x6e_76_e5,
      description: [
        '**Now playing**',
        '[Track current0000](https://www.youtube.com/watch?v=current0000) · `1:01 / 3:33` · <@42>',
        '',
        '**Up next**',
        '`1.` [Track track000001](https://www.youtube.com/watch?v=track000001) · `1:00` · <@7>',
        '`2.` [Track track000002](https://www.youtube.com/watch?v=track000002) · `1:00` · <@7>',
      ].join('\n'),
      footer: { text: 'Page 1/1 · 2 songs · 2:00 total' },
      timestamp: '2026-11-14T12:00:00.000Z',
    });
  });

  it('numbers later pages from their queue position', () => {
    const lines = queueEmbed(BOT, current, tracks(25), 3, NOW).description?.split('\n') ?? [];

    expect(lines.slice(4)).toEqual([
      expect.stringMatching(/^`21\.` \[Track track000021\]/),
      expect.stringMatching(/^`22\.` /),
      expect.stringMatching(/^`23\.` /),
      expect.stringMatching(/^`24\.` /),
      expect.stringMatching(/^`25\.` /),
    ]);
  });

  it.each([
    [0, 'Page 1/3 · 21 songs · 21:00 total'],
    [4, 'Page 3/3 · 21 songs · 21:00 total'],
  ])('shows the nearest page for page %i', (page, expected) => {
    expect(queueEmbed(BOT, current, tracks(21), page, NOW).footer).toEqual({ text: expected });
  });

  it('shows a paused song and an empty queue', () => {
    const embed = queueEmbed(BOT, { ...current, paused: true }, [], 1, NOW);

    expect(embed.description?.split('\n')).toEqual([
      '**Paused**',
      expect.any(String),
      '',
      '**Up next**',
      'Nothing queued',
    ]);
    expect(embed.footer).toEqual({ text: 'Page 1/1 · 0 songs · 0:00 total' });
  });

  it('shows the loop mode in the footer', () => {
    const embed = queueEmbed(BOT, { ...current, loop: 'queue' }, tracks(2), 1, NOW);

    expect(embed.footer).toEqual({
      text: 'Page 1/1 · 2 songs · 2:00 total · 🔁 Looping the queue',
    });
  });
});

describe(queuePages, () => {
  it.each([
    [0, 1, { pages: 1, shown: 1 }],
    [10, 2, { pages: 1, shown: 1 }],
    [11, 2, { pages: 2, shown: 2 }],
    [21, 0, { pages: 3, shown: 1 }],
    [21, 4, { pages: 3, shown: 3 }],
  ])('pages %i songs, showing page %i as %o', (count, page, expected) => {
    expect(queuePages(count, page)).toEqual(expected);
  });
});

describe(trackLink, () => {
  it('escapes markdown and brackets in the title', () => {
    const track = makeTrack({ id: 'aaaaaaaaaaa', title: '**Loud** [Live] _mix_ `x`' });

    expect(trackLink(track)).toBe(
      String.raw`[\*\*Loud\*\* \[Live\] \_mix\_ \`x\`](https://www.youtube.com/watch?v=aaaaaaaaaaa)`,
    );
  });
});

describe(formatProgress, () => {
  it.each([
    [0, 200_000, '●─────────────────── 0:00 / 3:20'],
    [100_000, 200_000, '━━━━━━━━━━●───────── 1:40 / 3:20'],
    [199_999, 200_000, '━━━━━━━━━━━━━━━━━━━● 3:19 / 3:20'],
    [250_000, 200_000, '━━━━━━━━━━━━━━━━━━━● 3:20 / 3:20'],
    [95_000, 0, '1:35'],
  ])('shows %i ms of %i ms as %s', (elapsedMs, durationMs, expected) => {
    expect(formatProgress(elapsedMs, durationMs)).toBe(expected);
  });
});

describe(formatPosition, () => {
  it('shows only the elapsed time of a track without a duration', () => {
    expect(formatPosition(95_000, 0)).toBe('1:35');
    expect(formatPosition(95_000, 213_000)).toBe('1:35 / 3:33');
  });
});

describe(formatSpan, () => {
  it.each([
    [0, '1 minute'],
    [89_999, '1 minute'],
    [90_000, '2 minutes'],
    [3_600_000, '1 hour'],
    [3_660_000, '1 hour 1 minute'],
    [7_380_000, '2 hours 3 minutes'],
  ])('rounds %ims to the nearest minute', (durationMs, text) => {
    expect(formatSpan(durationMs)).toBe(text);
  });
});

describe(formatDuration, () => {
  it.each([
    [0, '0:00'],
    [999, '0:00'],
    [59_000, '0:59'],
    [600_000, '10:00'],
    [3_600_000, '1:00:00'],
    [3_723_000, '1:02:03'],
  ])('formats %i ms as %s', (durationMs, expected) => {
    expect(formatDuration(durationMs)).toBe(expected);
  });
});

describe(parsePosition, () => {
  it.each([
    ['83', 83_000],
    ['0', 0],
    ['1:23', 83_000],
    ['1:5', 65_000],
    ['90:00', 5_400_000],
    ['1:02:03', 3_723_000],
    [' 0:05 ', 5000],
  ])('reads %j as %i ms', (text, positionMs) => {
    expect(parsePosition(text)).toBe(positionMs);
  });

  it.each(['', 'soon', '1:60', '1:2:3:4', '-5', '1.5', ':30', '1:', '1:234', '9'.repeat(20)])(
    'refuses %j',
    (text) => {
      expect(parsePosition(text)).toBeUndefined();
    },
  );
});
