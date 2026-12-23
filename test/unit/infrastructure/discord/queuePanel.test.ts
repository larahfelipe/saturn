import { ButtonStyle, ComponentType } from 'discord.js';
import { describe, expect, it } from 'vitest';

import { queuePageRows } from '../../../../src/infrastructure/discord/queuePanel.ts';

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
