import { describe, expect, it } from 'vitest';

import { COMMAND_DEFINITIONS } from '../../../../../src/infrastructure/discord/commands/commandDefinitions.ts';
import { helpEmbed } from '../../../../../src/infrastructure/discord/views/helpEmbed.ts';

const BOT = { avatarUrl: undefined, username: 'Saturn' };

describe(helpEmbed, () => {
  it('names every command once', () => {
    const text = JSON.stringify(helpEmbed(BOT, COMMAND_DEFINITIONS).fields);

    for (const { name } of COMMAND_DEFINITIONS) {
      expect(text.split(`\`/${name}\``)).toHaveLength(2);
    }
  });

  it('lists a command no group names under More', () => {
    const extra = { ...COMMAND_DEFINITIONS[0], description: 'Something new', name: 'later' };

    const fields = helpEmbed(BOT, [extra] as unknown as typeof COMMAND_DEFINITIONS).fields;

    expect(fields).toEqual([{ name: 'More', value: '`/later` · Something new' }]);
  });

  it('lists an alias on its own line when the command it stands for is missing', () => {
    const unpause = COMMAND_DEFINITIONS.filter(({ name }) => name === 'unpause');

    expect(helpEmbed(BOT, unpause).fields).toEqual([
      { name: 'More', value: '`/unpause` · Resume the paused song (same as /resume)' },
    ]);
  });
});
