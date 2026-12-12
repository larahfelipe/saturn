import { ButtonStyle, ComponentType } from 'discord.js';
import { describe, expect, it } from 'vitest';

import {
  parseQueuePage,
  queuePageRows,
} from '../../../../src/infrastructure/discord/queuePanel.ts';

const GUILD = '123456789012345678';

/** The buttons for page `shown` of three. */
function buttonsOf(shown: number) {
  return queuePageRows(GUILD, shown, 3).flatMap((row) => row.components);
}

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

describe(parseQueuePage, () => {
  it('reads the page and guild of a button it built', () => {
    const [previous, next] = buttonsOf(2);
    const ids = [previous, next].map((button) =>
      button !== undefined && 'custom_id' in button ? button.custom_id : '',
    );

    expect(ids.map((id) => parseQueuePage(id))).toEqual([
      { guildId: GUILD, page: 1 },
      { guildId: GUILD, page: 3 },
    ]);
  });

  it.each([
    'queue:2:42',
    `queue::${GUILD}`,
    `queue:123456:${GUILD}`,
    `queue:2:${GUILD}:extra`,
    `player:queue:${GUILD}`,
  ])('ignores %s', (customId) => {
    expect(parseQueuePage(customId)).toBeUndefined();
  });
});
