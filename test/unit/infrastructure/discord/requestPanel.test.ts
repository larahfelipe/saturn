import { ButtonStyle, ComponentType } from 'discord.js';
import { describe, expect, it } from 'vitest';

import {
  alternativeOption,
  parseRequestAction,
  requestRows,
  trackOption,
} from '../../../../src/infrastructure/discord/requestPanel.ts';
import { makeTrack } from '../../../fixtures/tracks.ts';

const GUILD = '123456789012345678';
const REQUEST = '0b7e7c1e-5f1a-4c3e-9d2a-6f4b8a1c2d3e';

function option(value: string) {
  return { label: `Song ${value}`, value };
}

describe(requestRows, () => {
  it('offers the other results and Undo', () => {
    const options = [option('a'), option('b')];

    expect(requestRows({ guildId: GUILD, options, requestId: REQUEST, undo: true })).toEqual([
      {
        components: [
          {
            custom_id: `request:swap:${GUILD}:${REQUEST}`,
            options,
            placeholder: 'Wrong song? Pick another result',
            type: ComponentType.StringSelect,
          },
        ],
        type: ComponentType.ActionRow,
      },
      {
        components: [
          {
            custom_id: `request:undo:${GUILD}:${REQUEST}`,
            emoji: { name: '↩️' },
            label: 'Undo',
            style: ButtonStyle.Secondary,
            type: ComponentType.Button,
          },
        ],
        type: ComponentType.ActionRow,
      },
    ]);
  });

  it('leaves out the picker without results and Undo when not asked', () => {
    expect(requestRows({ guildId: GUILD, options: [], requestId: REQUEST, undo: true })).toEqual([
      expect.objectContaining({ components: [expect.objectContaining({ label: 'Undo' })] }),
    ]);
    expect(requestRows({ guildId: GUILD, options: [], requestId: REQUEST, undo: false })).toEqual(
      [],
    );
  });

  it('offers each video once, within the limits of Discord', () => {
    const many = Array.from({ length: 30 }, (_, index) => option(`v${index}`));
    const options = [option('v1'), option('x'.repeat(101)), ...many];

    const [picker] = requestRows({ guildId: GUILD, options, requestId: REQUEST, undo: false });

    const offered = picker?.components[0];
    expect(offered?.type).toBe(ComponentType.StringSelect);
    const values =
      offered?.type === ComponentType.StringSelect ? offered.options.map(({ value }) => value) : [];
    expect(values).toHaveLength(25);
    expect(new Set(values).size).toBe(25);
    expect(values.slice(0, 3)).toEqual(['v1', 'v0', 'v2']);
  });
});

describe(alternativeOption, () => {
  it('shows the title, then the artist and length', () => {
    expect(
      alternativeOption({
        artist: 'Rick Astley',
        durationMs: 213_000,
        title: 'Never Gonna Give You Up',
        url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      }),
    ).toEqual({
      description: 'Rick Astley · 3:33',
      label: 'Never Gonna Give You Up',
      value: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    });
  });

  it('marks a live stream and goes without an unknown artist', () => {
    expect(
      alternativeOption({ artist: undefined, durationMs: 0, title: 'Radio', url: 'https://a.b/c' }),
    ).toMatchObject({ description: 'Live', label: 'Radio' });
  });

  it('shortens long text without splitting a character', () => {
    const { description = '', label } = alternativeOption({
      artist: 'A'.repeat(120),
      durationMs: 1000,
      title: `${'T'.repeat(98)}🎵🎵`,
      url: 'https://a.b/c',
    });

    expect(label).toBe(`${'T'.repeat(98)}…`);
    expect(description).toBe(`${'A'.repeat(99)}…`);
  });
});

describe(trackOption, () => {
  it('describes a track like a search result', () => {
    const track = makeTrack({ durationMs: 61_000, title: 'Neon Harbor' });

    expect(trackOption(track)).toEqual({
      description: 'Rick Astley · 1:01',
      label: 'Neon Harbor',
      value: track.url,
    });
  });
});

describe(parseRequestAction, () => {
  it.each(['swap', 'undo'] as const)('reads the %s action', (action) => {
    expect(parseRequestAction(`request:${action}:${GUILD}:${REQUEST}`)).toEqual({
      action,
      guildId: GUILD,
      requestId: REQUEST,
    });
  });

  it.each([
    `request:skip:${GUILD}:${REQUEST}`,
    `request:undo:42:${REQUEST}`,
    `request:undo:${GUILD}:not-a-request`,
    `request:undo:${GUILD}:${REQUEST}:x`,
    `request:undo:${GUILD}:${REQUEST.toUpperCase()}`,
    `player:pause:${GUILD}`,
  ])('rejects %s', (customId) => {
    expect(parseRequestAction(customId)).toBeUndefined();
  });
});
