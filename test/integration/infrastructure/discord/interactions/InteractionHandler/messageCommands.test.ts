import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { TrackNotFoundError } from '../../../../../../src/application/errors.ts';
import type { PlaybackService } from '../../../../../../src/application/music/PlaybackService.ts';
import type { PlayerRegistry } from '../../../../../../src/application/music/PlayerRegistry.ts';
import { PLAY_MESSAGE_COMMAND } from '../../../../../../src/infrastructure/discord/commands/commandDefinitions.ts';
import { InteractionHandler } from '../../../../../../src/infrastructure/discord/interactions/InteractionHandler.ts';
import type { PlayerCardPresenter } from '../../../../../../src/infrastructure/discord/presenters/PlayerCardPresenter.ts';
import { queuedCard } from '../../../../../../src/infrastructure/discord/views/queuedCard.ts';
import { upcomingIds } from '../../../../../fixtures/commands.ts';
import type {
  FakeResolver,
  FakeVoiceConnector,
  RecordingLogger,
} from '../../../../../fixtures/fakes.ts';
import { flush, flushTimers, trackUrl } from '../../../../../fixtures/fakes.ts';
import {
  COMPONENTS_V2,
  EPHEMERAL,
  handlerWorld,
  playInteraction,
} from '../../../../../fixtures/handlerWorld.ts';
import {
  FakeMessageCommandInteraction,
  GUILD_ID,
  USER_ID,
  VOICE_CHANNEL_ID,
} from '../../../../../fixtures/interactions.ts';
import type { MessageCommandInteractionOptions } from '../../../../../fixtures/interactions.ts';
import { makeTrack } from '../../../../../fixtures/tracks.ts';

const QUEUED = {
  position: 1,
  rows: [],
  startsInMs: undefined,
  track: makeTrack({ id: 'bbbbbbbbbbb' }),
};

function playMessage(init: MessageCommandInteractionOptions = {}): FakeMessageCommandInteraction {
  return new FakeMessageCommandInteraction(PLAY_MESSAGE_COMMAND, {
    message: { content: `this one is great ${trackUrl('aaaaaaaaaaa')}` },
    ...init,
  });
}

describe(InteractionHandler, () => {
  let resolver: FakeResolver;
  let voice: FakeVoiceConnector;
  let registry: PlayerRegistry;
  let logger: RecordingLogger;
  let recorded: string[];
  let handler: InteractionHandler;
  let cards: PlayerCardPresenter;
  let playback: PlaybackService;

  beforeEach(() => {
    ({ cards, handler, logger, playback, recorded, registry, resolver, voice } = handlerWorld());
  });

  afterEach(() => {
    cards.dispose();
  });

  describe('message commands', () => {
    it('defers Play in Saturn, then plays the link of the message with the player card', async () => {
      const interaction = playMessage();

      await handler.handle(interaction.asInteraction());
      await flushTimers();

      expect(interaction.responses).toEqual([
        { method: 'deferReply' },
        {
          method: 'editReply',
          options: expect.objectContaining({ flags: COMPONENTS_V2 }) as unknown,
        },
      ]);
      expect(resolver.calls.map(({ request }) => request)).toEqual([
        expect.objectContaining({ query: trackUrl('aaaaaaaaaaa'), requestedBy: USER_ID }),
      ]);
      expect(cards.isLive(GUILD_ID, interaction.replyMessage.id)).toBe(true);
      expect(voice.calls[0]?.target).toEqual({ channelId: VOICE_CHANNEL_ID, guildId: GUILD_ID });
      expect(recorded).toEqual([PLAY_MESSAGE_COMMAND]);
    });

    it.each<[string, MessageCommandInteractionOptions]>([
      [
        'an embed',
        {
          message: {
            content: 'look',
            embeds: [{ description: null, url: trackUrl('bbbbbbbbbbb') }],
          },
        },
      ],
      [
        'the text of an embed',
        {
          message: {
            content: '',
            embeds: [{ description: `Now playing ${trackUrl('bbbbbbbbbbb')}`, url: null }],
          },
        },
      ],
      [
        'a card Saturn sent',
        { message: { components: queuedCard(QUEUED).components, content: '' } },
      ],
      [
        'a forwarded card',
        {
          forwarded: { components: queuedCard(QUEUED).components, content: '' },
          message: { content: '' },
        },
      ],
      [
        'a forwarded message',
        { forwarded: { content: trackUrl('bbbbbbbbbbb') }, message: { content: '' } },
      ],
    ])('plays the link of %s', async (_, init) => {
      await handler.handle(playMessage(init).asInteraction());

      expect(resolver.calls.map(({ request }) => request.query)).toEqual([trackUrl('bbbbbbbbbbb')]);
    });

    it('queues the link behind a play of the same guild that is still being acknowledged', async () => {
      const slow = Promise.withResolvers<undefined>();
      const first = playInteraction('aaaaaaaaaaa');
      first.acknowledgement = slow.promise;
      const second = playMessage({ message: { content: trackUrl('bbbbbbbbbbb') } });

      const handled = [first, second].map((interaction) =>
        handler.handle(interaction.asInteraction()),
      );
      await flush();
      slow.resolve(undefined);
      await Promise.all(handled);

      expect(resolver.calls.map(({ request }) => request.query)).toEqual([
        trackUrl('aaaaaaaaaaa'),
        trackUrl('bbbbbbbbbbb'),
      ]);
      expect(upcomingIds(playback)).toEqual(['bbbbbbbbbbb']);
    });

    it.each<[string, MessageCommandInteractionOptions, string]>([
      [
        'a message without a link',
        { message: { content: 'never gonna give you up' } },
        'That message has no YouTube video or playlist link',
      ],
      [
        'a member outside a voice channel',
        { voiceChannelId: null },
        'Join a voice channel first, then try again',
      ],
    ])('refuses privately, without deferring, %s', async (_, init, reason) => {
      const interaction = playMessage(init);

      await handler.handle(interaction.asInteraction());

      expect(interaction.responses).toEqual([
        { method: 'reply', options: { content: reason, flags: EPHEMERAL } },
      ]);
      expect(resolver.calls).toHaveLength(0);
      expect(registry.size).toBe(0);
      expect(logger.contextOf('info', 'command refused')).toMatchObject({
        command: PLAY_MESSAGE_COMMAND,
        reason,
      });
      expect(recorded).toEqual([PLAY_MESSAGE_COMMAND]);
    });

    it('replaces the public placeholder with a private reply to a failed lookup', async () => {
      resolver.failWith = new TrackNotFoundError();
      const interaction = playMessage();

      await handler.handle(interaction.asInteraction());

      expect(interaction.responses).toEqual([
        { method: 'deferReply' },
        { method: 'deleteReply' },
        {
          method: 'followUp',
          options: {
            content: 'No YouTube video matches your search. Try other words, or paste a link',
            flags: EPHEMERAL,
          },
        },
      ]);
    });

    it('rejects an unknown message command, or a slash command name, without counting it', async () => {
      const interactions = [
        new FakeMessageCommandInteraction('Translate'),
        new FakeMessageCommandInteraction('play'),
      ];

      for (const interaction of interactions) await handler.handle(interaction.asInteraction());

      for (const interaction of interactions) {
        expect(interaction.responses).toEqual([
          { method: 'reply', options: { content: 'Unknown command', flags: EPHEMERAL } },
        ]);
      }
      expect(recorded).toEqual([]);
      expect(logger.contextOf('warn', 'unknown command')).toMatchObject({ command: 'Translate' });
    });

    it('rejects a message command outside a cached guild without running it', async () => {
      const interaction = playMessage({ cached: false, guildId: null });

      await handler.handle(interaction.asInteraction());

      expect(interaction.responses).toEqual([
        {
          method: 'reply',
          options: { content: 'This command can only be used in a server', flags: EPHEMERAL },
        },
      ]);
      expect(resolver.calls).toHaveLength(0);
      expect(recorded).toEqual([]);
    });
  });
});
