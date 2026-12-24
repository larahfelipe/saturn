import { describe, expect, it } from 'vitest';

import {
  parseRequestAction,
  requestCustomId,
} from '../../../../../src/infrastructure/discord/customIds/requestCustomId.ts';

const GUILD = '123456789012345678';
const REQUEST = '0b7e7c1e-5f1a-4c3e-9d2a-6f4b8a1c2d3e';

describe(requestCustomId, () => {
  it.each(['swap', 'undo'] as const)(
    'writes a %s ID that parseRequestAction reads back',
    (action) => {
      const customId = requestCustomId(action, GUILD, REQUEST);

      expect(customId).toBe(`request:${action}:${GUILD}:${REQUEST}`);
      expect(parseRequestAction(customId)).toEqual({ action, guildId: GUILD, requestId: REQUEST });
    },
  );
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
