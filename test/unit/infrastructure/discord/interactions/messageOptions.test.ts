import { MessageFlags } from 'discord.js';
import { describe, expect, it } from 'vitest';

import {
  privateOptions,
  publicOptions,
} from '../../../../../src/infrastructure/discord/interactions/messageOptions.ts';
import { noticeCard } from '../../../../../src/infrastructure/discord/views/noticeCard.ts';

describe('message options', () => {
  const view = noticeCard('Hello');

  it('keeps a private card a card', () => {
    expect(privateOptions({ view })).toEqual({
      ...view,
      flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
    });
  });

  it('marks other private replies ephemeral', () => {
    expect(privateOptions({ content: 'Hello' })).toEqual({
      content: 'Hello',
      flags: MessageFlags.Ephemeral,
    });
  });

  it('sends public replies as they are', () => {
    expect(publicOptions({ view })).toBe(view);
    expect(publicOptions({ content: 'Hello' })).toEqual({ content: 'Hello' });
  });
});
