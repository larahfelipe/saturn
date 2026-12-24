import { MessageFlags } from 'discord.js';
import { describe, expect, it } from 'vitest';

import { queuedCard } from '../../../../../src/infrastructure/discord/views/queuedCard.ts';
import { requestRows } from '../../../../../src/infrastructure/discord/views/requestRows.ts';
import { labels, texts } from '../../../../fixtures/cards.ts';
import { makeTrack } from '../../../../fixtures/tracks.ts';

const GUILD = '123456789012345678';

describe(queuedCard, () => {
  const track = makeTrack({ durationMs: 61_000, requestedBy: '42', title: 'Neon Harbor' });

  it('shows the song, its position, who added it and the request controls', () => {
    const rows = requestRows({ guildId: GUILD, options: [], requestId: 'id', undo: true });

    const payload = queuedCard({ position: 3, rows, startsInMs: undefined, track });

    expect(payload.flags).toBe(MessageFlags.IsComponentsV2);
    expect(payload.allowedMentions).toEqual({ parse: [] });
    expect(payload.components[0]).toMatchObject({ accent_color: 0xff_b3_19 });
    expect(texts(payload)).toEqual([
      '-# 🎶 Added to the queue · position 3',
      `### [Neon Harbor](${track.url})\n[Rick Astley](https://www.youtube.com/@RickAstleyYT) · 1:01`,
      '-# Added by <@42>',
    ]);
    expect(labels(payload)).toEqual(['Undo']);
  });

  it.each([
    [0, 'Starts in less than a minute'],
    [59_999, 'Starts in less than a minute'],
    [60_000, 'Starts in about 1 minute'],
    [540_000, 'Starts in about 9 minutes'],
    [3_900_000, 'Starts in about 1 hour 5 minutes'],
  ])('tells when a song queued %ims before its turn starts', (startsInMs, line) => {
    expect(texts(queuedCard({ position: 2, rows: [], startsInMs, track })).at(-1)).toBe(
      `${line}\n-# Added by <@42>`,
    );
  });
});
