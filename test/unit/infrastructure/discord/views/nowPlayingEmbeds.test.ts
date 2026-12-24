import { describe, expect, it } from 'vitest';

import {
  nowPlayingEmbed,
  nowPlayingProgressEmbed,
} from '../../../../../src/infrastructure/discord/views/nowPlayingEmbeds.ts';
import { makeTrack } from '../../../../fixtures/tracks.ts';

describe('now playing embeds', () => {
  it('builds the now playing embed', () => {
    const track = makeTrack({ durationMs: 213_000, requestedBy: '42' });

    expect(nowPlayingEmbed(track)).toEqual({
      author: {
        name: 'Now playing',
      },
      color: 0x1e_d7_60,
      description: 'Requested by <@42>',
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
});
