import { describe, expect, it } from 'vitest';

import { standardEmbed } from '../../../../../src/infrastructure/discord/views/standardEmbed.ts';
import {
  nowPlayingEmbed,
  nowPlayingProgressEmbed,
  playlistEmbed,
  queuedEmbed,
  withdrawnEmbed,
} from '../../../../../src/infrastructure/discord/views/trackEmbeds.ts';
import { makeTrack } from '../../../../fixtures/tracks.ts';

const NOW = new Date('2026-11-14T12:00:00.000Z');
const BOT = { avatarUrl: 'https://cdn.discordapp.com/avatars/1/a.png', username: 'Saturn' };
const PLAYLIST = {
  complete: true,
  count: 12,
  title: 'Road [trip]',
  url: 'https://www.youtube.com/playlist?list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI',
};

describe('track embeds', () => {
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
