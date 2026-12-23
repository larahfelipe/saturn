import { ComponentType } from 'discord.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { PlaybackService } from '../../../../../src/application/music/PlaybackService.ts';
import type { PlayerRegistry } from '../../../../../src/application/music/PlayerRegistry.ts';
import { PLAY_MESSAGE_COMMAND } from '../../../../../src/infrastructure/discord/commands/commandDefinitions.ts';
import type {
  CommandHandlers,
  MessageCommandContext,
} from '../../../../../src/infrastructure/discord/commands/CommandHandler.ts';
import { createCommandHandlers } from '../../../../../src/infrastructure/discord/commands/createCommandHandlers.ts';
import { createMessageCommandHandlers } from '../../../../../src/infrastructure/discord/commands/createMessageCommandHandlers.ts';
import type { PlayerCardPresenter } from '../../../../../src/infrastructure/discord/presenters/PlayerCardPresenter.ts';
import {
  anyRequestId,
  commandWorld,
  contents,
  context,
  playAndReply,
  PLAYLIST_URL,
  upcomingIds,
} from '../../../../fixtures/commands.ts';
import type { FakeResolver, FakeVoiceConnector } from '../../../../fixtures/fakes.ts';
import { trackUrl } from '../../../../fixtures/fakes.ts';
import { GUILD_ID, TEXT_CHANNEL_ID } from '../../../../fixtures/interactions.ts';

function messageContext(overrides: Partial<MessageCommandContext> = {}): MessageCommandContext {
  return {
    channelId: TEXT_CHANNEL_ID,
    guildId: GUILD_ID,
    text: `listen to this ${trackUrl('aaaaaaaaaaa')} so good`,
    userId: '42',
    voiceChannelId: 'voice-1',
    ...overrides,
  };
}

describe(createMessageCommandHandlers, () => {
  let cards: PlayerCardPresenter;
  let handlers: CommandHandlers;
  let playback: PlaybackService;
  let registry: PlayerRegistry;
  let resolver: FakeResolver;
  let voice: FakeVoiceConnector;

  beforeEach(() => {
    const world = commandWorld();
    ({ cards, playback, registry, resolver, voice } = world);
    handlers = createCommandHandlers(world.dependencies);
  });

  afterEach(() => {
    cards.dispose();
  });

  describe(PLAY_MESSAGE_COMMAND, () => {
    let playMessage: ReturnType<typeof createMessageCommandHandlers>[typeof PLAY_MESSAGE_COMMAND];

    beforeEach(() => {
      playMessage = createMessageCommandHandlers({ cards, links: resolver, playback })[
        PLAY_MESSAGE_COMMAND
      ];
    });

    it('defers, then plays the link of the message with the player card', async () => {
      expect(playMessage.defer).toBe(true);

      const reply = await playMessage.execute(messageContext());

      expect(contents(reply)).toContain(`player:pause:${GUILD_ID}`);
      expect(reply.embeds).toEqual([
        expect.objectContaining({
          author: { icon_url: expect.any(String) as string, name: 'Now playing' },
          description: 'Requested by <@42> Enjoy!',
          title: 'Track aaaaaaaaaaa',
        }),
      ]);
      expect(voice.calls[0]?.target).toEqual({ channelId: 'voice-1', guildId: GUILD_ID });
    });

    it('queues the link after the others, with Undo', async () => {
      await playAndReply(handlers);
      await handlers.play.execute(context({ query: trackUrl('bbbbbbbbbbb') }));

      const reply = await playMessage.execute(
        messageContext({ text: trackUrl('ccccccccccc'), userId: '43' }),
      );

      expect(reply.embeds).toEqual([
        expect.objectContaining({
          description: expect.stringContaining(
            'Added to the queue by <@43> at position 2',
          ) as string,
          title: 'Track ccccccccccc',
        }),
      ]);
      expect(reply.components).toEqual([
        {
          components: [expect.objectContaining({ custom_id: anyRequestId('undo') })],
          type: ComponentType.ActionRow,
        },
      ]);
      expect(upcomingIds(playback)).toEqual(['bbbbbbbbbbb', 'ccccccccccc']);
    });

    it('queues a playlist link', async () => {
      resolver.playlist = { ids: ['aaaaaaaaaaa', 'bbbbbbbbbbb'], title: 'Road trip' };

      const reply = await playMessage.execute(messageContext({ text: PLAYLIST_URL }));

      expect(reply.followUp?.embeds).toEqual([
        expect.objectContaining({ author: { name: 'Queued playlist' } }),
      ]);
      expect(upcomingIds(playback)).toEqual(['bbbbbbbbbbb']);
    });

    it('refuses privately, before it is deferred, outside a voice channel', () => {
      expect(playMessage.refuse?.(messageContext({ voiceChannelId: undefined }))).toEqual({
        content: 'Join a voice channel first, then try again',
        ephemeral: true,
      });
      expect(playMessage.refuse?.(messageContext())).toBeUndefined();
    });

    it('refuses privately, before it is deferred, a message without a link', async () => {
      const unlinked = messageContext({ text: 'never gonna give you up' });
      const refusal = {
        content: 'That message has no YouTube video or playlist link',
        ephemeral: true,
      };

      expect(playMessage.refuse?.(unlinked)).toEqual(refusal);
      expect(await playMessage.execute(unlinked)).toEqual(refusal);
      expect(registry.size).toBe(0);
    });
  });
});
