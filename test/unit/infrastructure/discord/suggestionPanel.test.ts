import { ComponentType } from 'discord.js';
import { describe, expect, it } from 'vitest';

import {
  parseSuggestionGuild,
  suggestionRows,
} from '../../../../src/infrastructure/discord/suggestionPanel.ts';

const GUILD = '123456789012345678';
const OPTION = { label: 'Take On Me', value: 'https://www.youtube.com/watch?v=djV11Xbc914' };

describe(suggestionRows, () => {
  it('offers the options in one picker that names the guild', () => {
    expect(suggestionRows(GUILD, [OPTION])).toEqual([
      {
        components: [
          {
            custom_id: `similar:${GUILD}`,
            options: [OPTION],
            placeholder: 'Add one of these songs to the queue',
            type: ComponentType.StringSelect,
          },
        ],
        type: ComponentType.ActionRow,
      },
    ]);
  });

  it('leaves the picker out without options', () => {
    expect(suggestionRows(GUILD, [])).toEqual([]);
  });
});

describe(parseSuggestionGuild, () => {
  it('reads the guild of a picker it built', () => {
    const [row] = suggestionRows(GUILD, [OPTION]);

    expect(parseSuggestionGuild(row?.components[0]?.custom_id ?? '')).toBe(GUILD);
  });

  it.each([
    `similar:${GUILD}:extra`,
    'similar:42',
    `player:similar:${GUILD}`,
    `request:swap:${GUILD}:00000000-0000-0000-0000-000000000000`,
  ])('ignores %s', (customId) => {
    expect(parseSuggestionGuild(customId)).toBeUndefined();
  });
});
