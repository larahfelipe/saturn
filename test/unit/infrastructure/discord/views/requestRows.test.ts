import { ButtonStyle, ComponentType } from 'discord.js';
import { describe, expect, it } from 'vitest';

import { requestRows } from '../../../../../src/infrastructure/discord/views/requestRows.ts';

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
