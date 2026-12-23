import { describe, expect, it } from 'vitest';

import { standardEmbed } from '../../../../../src/infrastructure/discord/views/standardEmbed.ts';

const NOW = new Date('2026-11-14T12:00:00.000Z');
const BOT = { avatarUrl: 'https://cdn.discordapp.com/avatars/1/a.png', username: 'Saturn' };

describe(standardEmbed, () => {
  it('builds the standard embed', () => {
    expect(standardEmbed(BOT, 'Hello', NOW)).toEqual({
      author: { icon_url: BOT.avatarUrl, name: 'Saturn' },
      color: 0x6e_76_e5,
      description: 'Hello',
      footer: { text: 'From space' },
      timestamp: '2026-11-14T12:00:00.000Z',
    });
  });

  it('leaves the avatar out of the standard embed when the bot has none', () => {
    expect(standardEmbed({ avatarUrl: undefined, username: 'Saturn' }, 'Hello', NOW)).toEqual({
      author: { name: 'Saturn' },
      color: 0x6e_76_e5,
      description: 'Hello',
      footer: { text: 'From space' },
      timestamp: '2026-11-14T12:00:00.000Z',
    });
  });
});
