import { ButtonStyle, ComponentType } from 'discord.js';
import { describe, expect, it } from 'vitest';

import { endedCard } from '../../../../../src/infrastructure/discord/views/endedCard.ts';
import { buttons, texts } from '../../../../fixtures/cards.ts';
import { makeTrack } from '../../../../fixtures/tracks.ts';

const GUILD = '123456789012345678';
const TRACK = makeTrack({ durationMs: 213_000, id: 'aaaaaaaaaaa', title: 'Neon Harbor' });

describe(endedCard, () => {
  it.each([
    ['finished', undefined, 'The queue finished.'],
    [
      'stopped',
      { kind: 'stop', userId: '300000000000000003' },
      'Stopped by <@300000000000000003>.',
    ],
    ['stopped', undefined, 'Playback was stopped.'],
    ['channel-empty', undefined, 'Everyone left <#223456789012345678>, so I left too.'],
    ['connection-lost', undefined, 'The voice connection was lost.'],
  ] as const)('explains playback that ended as %s', (reason, note, explanation) => {
    const payload = endedCard({
      channelId: '223456789012345678',
      guildId: GUILD,
      note,
      offers: false,
      reason,
      recap: undefined,
    });

    expect(texts(payload)).toEqual(['### ⏹️ Playback ended', explanation]);
    expect(buttons(payload)).toEqual([]);
    expect(payload.allowedMentions).toEqual({ parse: [] });
  });

  it('mentions the last skip when the queue finished after it', () => {
    const payload = endedCard({
      channelId: undefined,
      guildId: GUILD,
      note: { kind: 'skip', track: TRACK, userId: '300000000000000003' },
      offers: false,
      reason: 'finished',
      recap: undefined,
    });

    expect(texts(payload)[1]).toBe(
      'The queue finished.\n-# <@300000000000000003> skipped “Neon Harbor”',
    );
  });

  it.each([
    [{ durationMs: 20_000, requesters: 1, songs: 1 }, '-# 1 song · 1 minute · from 1 person'],
    [
      { durationMs: 3_120_000, requesters: 3, songs: 14 },
      '-# 14 songs · 52 minutes · from 3 people',
    ],
    [{ durationMs: 7_200_000, requesters: 2, songs: 30 }, '-# 30 songs · 2 hours · from 2 people'],
    [
      { durationMs: 3_900_000, requesters: 2, songs: 20 },
      '-# 20 songs · 1 hour 5 minutes · from 2 people',
    ],
  ])('sums up the session %#', (recap, line) => {
    const payload = endedCard({
      channelId: undefined,
      guildId: GUILD,
      offers: false,
      reason: 'finished',
      recap,
    });

    expect(texts(payload).at(-1)).toBe(line);
  });

  it('offers to play the session again, or songs like it', () => {
    const payload = endedCard({
      channelId: undefined,
      guildId: GUILD,
      offers: true,
      reason: 'finished',
      recap: { durationMs: 20_000, requesters: 1, songs: 1 },
    });

    expect(texts(payload).at(-1)).toBe('-# 1 song · 1 minute · from 1 person');
    expect(buttons(payload)).toEqual([
      {
        custom_id: `player:replay:${GUILD}`,
        emoji: { name: '🔄' },
        label: 'Play again',
        style: ButtonStyle.Primary,
        type: ComponentType.Button,
      },
      {
        custom_id: `player:radio:${GUILD}`,
        emoji: { name: '📻' },
        label: 'Keep the vibe',
        style: ButtonStyle.Secondary,
        type: ComponentType.Button,
      },
    ]);
  });
});
