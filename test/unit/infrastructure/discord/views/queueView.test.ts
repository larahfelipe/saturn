import { ButtonStyle, ComponentType } from 'discord.js';
import { describe, expect, it } from 'vitest';

import type { NowPlaying } from '../../../../../src/application/music/GuildPlayer.ts';
import {
  queueEmbed,
  queuePageRows,
  queuePages,
} from '../../../../../src/infrastructure/discord/views/queueView.ts';
import { makeTrack } from '../../../../fixtures/tracks.ts';

const NOW = new Date('2026-11-14T12:00:00.000Z');
const BOT = { avatarUrl: 'https://cdn.discordapp.com/avatars/1/a.png', username: 'Saturn' };
const GUILD = '123456789012345678';

/** The buttons for page `shown` of three. */
function buttonsOf(shown: number) {
  return queuePageRows(GUILD, shown, 3).flatMap((row) => row.components);
}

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

describe(queuePageRows, () => {
  it('offers the pages before and after the one shown', () => {
    expect(buttonsOf(2)).toEqual([
      {
        custom_id: `queue:1:${GUILD}`,
        emoji: { name: '◀️' },
        label: 'Previous page',
        style: ButtonStyle.Secondary,
        type: ComponentType.Button,
      },
      {
        custom_id: `queue:3:${GUILD}`,
        emoji: { name: '▶️' },
        label: 'Next page',
        style: ButtonStyle.Secondary,
        type: ComponentType.Button,
      },
    ]);
  });

  it.each([
    [1, [true, false]],
    [3, [false, true]],
  ])('disables the way past the end on page %i', (shown, disabled) => {
    expect(buttonsOf(shown).map((button) => button.disabled === true)).toEqual(disabled);
  });

  it('leaves the buttons out for a single page', () => {
    expect(queuePageRows(GUILD, 1, 1)).toEqual([]);
  });
});
