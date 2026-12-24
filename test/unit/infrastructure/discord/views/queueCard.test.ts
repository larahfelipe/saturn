import { MessageFlags } from 'discord.js';
import { describe, expect, it } from 'vitest';

import { queuePageCard } from '../../../../../src/infrastructure/discord/views/queueCard.ts';
import type { QueuePageView } from '../../../../../src/infrastructure/discord/views/queueCard.ts';
import { buttons, texts } from '../../../../fixtures/cards.ts';
import { makeNowPlaying, makeTrack } from '../../../../fixtures/tracks.ts';

const GUILD = '123456789012345678';

function page(overrides: Partial<QueuePageView> = {}) {
  return queuePageCard({
    current: makeNowPlaying({
      elapsedMs: 61_000,
      track: makeTrack({ id: 'current0000', requestedBy: '42' }),
    }),
    guildId: GUILD,
    page: 1,
    upcoming: tracks(2),
    ...overrides,
  });
}

function tracks(count: number) {
  return Array.from({ length: count }, (_, index) =>
    makeTrack({
      durationMs: 60_000,
      id: `track${String(index + 1).padStart(6, '0')}`,
      requestedBy: '7',
    }),
  );
}

describe(queuePageCard, () => {
  it('lists the current song and one page of the queue', () => {
    const payload = page();

    expect(payload.flags).toBe(MessageFlags.IsComponentsV2);
    expect(payload.allowedMentions).toEqual({ parse: [] });
    expect(texts(payload)).toEqual([
      '-# ▶️ Now playing\n[Track current0000](https://www.youtube.com/watch?v=current0000) · `1:01 / 3:33` · <@42>',
      [
        '**Up next**',
        '`1.` [Track track000001](https://www.youtube.com/watch?v=track000001) · `1:00` · <@7>',
        '`2.` [Track track000002](https://www.youtube.com/watch?v=track000002) · `1:00` · <@7>',
      ].join('\n'),
      '-# Page 1/1 · 2 songs · 2:00 total',
    ]);
    expect(buttons(payload)).toEqual([]);
  });

  it('numbers later pages from their queue position', () => {
    const lines = texts(page({ page: 3, upcoming: tracks(25) }))[1]?.split('\n') ?? [];

    expect(lines.slice(1).map((line) => line.split(' ', 1)[0])).toEqual([
      '`21.`',
      '`22.`',
      '`23.`',
      '`24.`',
      '`25.`',
    ]);
  });

  it.each([
    [0, 1, '-# Page 1/1 · 0 songs · 0:00 total'],
    [10, 2, '-# Page 1/1 · 10 songs · 10:00 total'],
    [11, 2, '-# Page 2/2 · 11 songs · 11:00 total'],
    [21, 0, '-# Page 1/3 · 21 songs · 21:00 total'],
    [21, 4, '-# Page 3/3 · 21 songs · 21:00 total'],
  ])('with %i songs, shows the page nearest to page %i', (count, wanted, summary) => {
    expect(texts(page({ page: wanted, upcoming: tracks(count) })).at(-1)).toBe(summary);
  });

  it('shows a paused song, an empty queue and the loop mode', () => {
    const lines = texts(
      page({ current: makeNowPlaying({ loop: 'queue', paused: true }), upcoming: [] }),
    );

    expect(lines[0]).toMatch(/^-# ⏸️ Paused\n/);
    expect(lines.slice(1)).toEqual([
      '**Up next**\nNothing queued',
      '-# Page 1/1 · 0 songs · 0:00 total · 🔁 Looping the queue',
    ]);
  });

  it.each([
    [1, [true, undefined]],
    [2, [undefined, undefined]],
    [3, [undefined, true]],
  ])('offers the pages around page %i, but none past the ends', (shown, disabled) => {
    const [previous, next] = buttons(page({ page: shown, upcoming: tracks(21) }));

    expect(previous).toMatchObject({
      custom_id: `queue:${shown - 1}:${GUILD}`,
      label: 'Previous page',
    });
    expect(next).toMatchObject({ custom_id: `queue:${shown + 1}:${GUILD}`, label: 'Next page' });
    expect([previous?.disabled, next?.disabled]).toEqual(disabled);
  });

  it('fits a page of the longest titles into the text Discord allows', () => {
    const longest = makeTrack({ requestedBy: '1'.repeat(19), title: '*'.repeat(100) });
    const payload = page({
      current: makeNowPlaying({ track: longest }),
      upcoming: Array.from({ length: 300 }, () => longest),
    });

    expect(texts(payload).join('').length).toBeLessThanOrEqual(4000);
  });
});
