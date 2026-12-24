import { describe, expect, it } from 'vitest';

import {
  parseQueuePage,
  queuePageCustomId,
} from '../../../../../src/infrastructure/discord/customIds/queuePageCustomId.ts';

const GUILD = '123456789012345678';

describe(parseQueuePage, () => {
  it('reads the page and guild of an ID queuePageCustomId wrote', () => {
    const customId = queuePageCustomId(GUILD, 3);

    expect(customId).toBe(`queue:3:${GUILD}`);
    expect(parseQueuePage(customId)).toEqual({ guildId: GUILD, page: 3 });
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
