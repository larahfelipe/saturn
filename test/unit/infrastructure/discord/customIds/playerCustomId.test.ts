import { describe, expect, it } from 'vitest';

import {
  parsePlayerAction,
  playerCustomId,
} from '../../../../../src/infrastructure/discord/customIds/playerCustomId.ts';

const GUILD = '123456789012345678';

describe(playerCustomId, () => {
  it('names the action and the guild, so parsePlayerAction reads them back', () => {
    const customId = playerCustomId('pause', GUILD);

    expect(customId).toBe(`player:pause:${GUILD}`);
    expect(parsePlayerAction(customId)).toEqual({ action: 'pause', guildId: GUILD });
  });
});

describe(parsePlayerAction, () => {
  it.each(['shuffle', 'previous', 'similar', 'autoplay', 'replay', 'radio'] as const)(
    'reads the %s action of a player button',
    (action) => {
      expect(parsePlayerAction(`player:${action}:${GUILD}`)).toEqual({ action, guildId: GUILD });
    },
  );

  it.each([
    ['pause', 'pause'],
    ['skip', 'skip'],
    ['stop', 'stop'],
    ['unpause', 'resume'],
  ] as const)('reads the %s button of replies sent before the card', (control, action) => {
    expect(parsePlayerAction(`${control}_${GUILD}`)).toEqual({ action, guildId: GUILD });
  });

  it.each([
    `player:dance:${GUILD}`,
    `volume_${GUILD}`,
    `resume_${GUILD}`,
    'stop',
    'pause_',
    `pause_${GUILD}_extra`,
    'pause_not-a-guild',
    `_${GUILD}`,
    'player:pause:42',
    `player:pause:${GUILD}:x`,
  ])('rejects %s', (customId) => {
    expect(parsePlayerAction(customId)).toBeUndefined();
  });
});
