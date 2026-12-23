import { describe, expect, it } from 'vitest';

import {
  parseSuggestionGuild,
  suggestionCustomId,
} from '../../../../../src/infrastructure/discord/customIds/suggestionCustomId.ts';

const GUILD = '123456789012345678';

describe(parseSuggestionGuild, () => {
  it('reads the guild of an ID suggestionCustomId wrote', () => {
    const customId = suggestionCustomId(GUILD);

    expect(customId).toBe(`similar:${GUILD}`);
    expect(parseSuggestionGuild(customId)).toBe(GUILD);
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
