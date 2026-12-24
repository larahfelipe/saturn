import { describe, expect, it } from 'vitest';

import { COMMAND_DEFINITIONS } from '../../../../../src/infrastructure/discord/commands/commandDefinitions.ts';
import { helpCard } from '../../../../../src/infrastructure/discord/views/helpCard.ts';
import { texts } from '../../../../fixtures/cards.ts';

describe(helpCard, () => {
  it('names every command once', () => {
    const [, ...sections] = texts(helpCard(COMMAND_DEFINITIONS));

    for (const { name } of COMMAND_DEFINITIONS) {
      expect(sections.join('\n').split(`\`/${name}\``)).toHaveLength(2);
    }
  });

  it('lists a command no group names under More', () => {
    const extra = { ...COMMAND_DEFINITIONS[0], description: 'Something new', name: 'later' };

    const [, ...sections] = texts(helpCard([extra] as unknown as typeof COMMAND_DEFINITIONS));

    expect(sections).toEqual(['**More**\n`/later` · Something new']);
  });

  it('lists an alias on its own line when the command it stands for is missing', () => {
    const [, ...sections] = texts(
      helpCard(COMMAND_DEFINITIONS.filter(({ name }) => name === 'unpause')),
    );

    expect(sections).toEqual(['**More**\n`/unpause` · Resume the paused song (same as /resume)']);
  });
});
