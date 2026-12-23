import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  NotInVoiceChannelError,
  QueuePositionError,
  TrackNotFoundError,
  TrackResolutionError,
  TrackUnavailableError,
} from '../../../../../../src/application/errors.ts';
import { PlaybackService } from '../../../../../../src/application/music/PlaybackService.ts';
import type { PlayerRegistry } from '../../../../../../src/application/music/PlayerRegistry.ts';
import { COMMAND_DEFINITIONS } from '../../../../../../src/infrastructure/discord/commands/commandDefinitions.ts';
import type { CommandName } from '../../../../../../src/infrastructure/discord/commands/commandDefinitions.ts';
import type { CommandHandler } from '../../../../../../src/infrastructure/discord/commands/CommandHandler.ts';
import { CommandRegistry } from '../../../../../../src/infrastructure/discord/commands/CommandRegistry.ts';
import { InteractionHandler } from '../../../../../../src/infrastructure/discord/interactions/InteractionHandler.ts';
import type { PlayerCardPresenter } from '../../../../../../src/infrastructure/discord/presenters/PlayerCardPresenter.ts';
import { BOT } from '../../../../../fixtures/commands.ts';
import type {
  FakeResolver,
  FakeVoiceConnector,
  RecordingLogger,
} from '../../../../../fixtures/fakes.ts';
import { flush, flushTimers, trackUrl } from '../../../../../fixtures/fakes.ts';
import {
  ALTERNATIVES,
  COMPONENTS_V2,
  EPHEMERAL,
  handlerWorld,
  optionsOf,
  playInteraction,
} from '../../../../../fixtures/handlerWorld.ts';
import type { FakeCardChannel } from '../../../../../fixtures/interactions.ts';
import {
  FakeCardMessage,
  FakeCommandInteraction,
  GUILD_ID,
  OTHER_GUILD_ID,
  USER_ID,
  VOICE_CHANNEL_ID,
} from '../../../../../fixtures/interactions.ts';

describe(InteractionHandler, () => {
  let resolver: FakeResolver;
  let voice: FakeVoiceConnector;
  let registry: PlayerRegistry;
  let logger: RecordingLogger;
  let recorded: string[];
  let handlers: Record<CommandName, CommandHandler>;
  let handler: InteractionHandler;
  let channel: FakeCardChannel;
  let cards: PlayerCardPresenter;

  beforeEach(() => {
    ({ cards, channel, handler, handlers, logger, recorded, registry, resolver, voice } =
      handlerWorld());
  });

  afterEach(() => {
    cards.dispose();
  });

  describe('slash commands', () => {
    it('defers play, then turns the reply into the player card', async () => {
      const interaction = playInteraction();

      await handler.handle(interaction.asInteraction());
      await flushTimers();

      expect(interaction.responses).toEqual([
        { method: 'deferReply' },
        {
          method: 'editReply',
          options: expect.objectContaining({
            allowedMentions: { parse: [] },
            flags: COMPONENTS_V2,
          }) as unknown,
        },
      ]);
      expect(optionsOf(interaction.responses[1])).toContain(`player:pause:${GUILD_ID}`);
      expect(cards.isLive(GUILD_ID, interaction.replyMessage.id)).toBe(true);
      expect(channel.messages).toEqual([]);
      expect(voice.calls[0]?.target).toEqual({ channelId: VOICE_CHANNEL_ID, guildId: GUILD_ID });
      expect(recorded).toEqual(['play']);
    });

    it('falls back to the plain reply and posts the card itself when Discord rejects it', async () => {
      const interaction = playInteraction();
      interaction.rejectComponents = true;

      await handler.handle(interaction.asInteraction());
      await flushTimers();

      expect(interaction.responses).toEqual([
        { method: 'deferReply' },
        {
          method: 'editReply',
          options: {
            embeds: [expect.objectContaining({ description: `Requested by <@${USER_ID}> Enjoy!` })],
          },
        },
      ]);
      expect(logger.contextOf('warn', 'player card reply failed')).toMatchObject({
        command: 'play',
      });
      expect(channel.messages).toHaveLength(1);
      expect(cards.isLive(GUILD_ID, 'message-1')).toBe(true);
    });

    it('moves the card to the reply to nowplaying', async () => {
      const play = playInteraction();
      await handler.handle(play.asInteraction());
      const interaction = new FakeCommandInteraction('nowplaying');
      interaction.replyMessage = new FakeCardMessage('nowplaying-reply');

      await handler.handle(interaction.asInteraction());

      expect(interaction.responses).toEqual([
        {
          method: 'reply',
          options: expect.objectContaining({ flags: COMPONENTS_V2, withResponse: true }) as unknown,
        },
      ]);
      expect(play.replyMessage.deleted).toBe(true);
      expect(cards.isLive(GUILD_ID, 'nowplaying-reply')).toBe(true);
    });

    it('answers nowplaying with the progress and keeps the card when Discord rejects it', async () => {
      const play = playInteraction();
      await handler.handle(play.asInteraction());
      const interaction = new FakeCommandInteraction('nowplaying');
      interaction.rejectComponents = true;

      await handler.handle(interaction.asInteraction());
      await flushTimers();

      expect(interaction.responses).toEqual([
        {
          method: 'reply',
          options: {
            embeds: [expect.objectContaining({ footer: { text: expect.any(String) as string } })],
          },
        },
      ]);
      expect(play.replyMessage.deleted).toBe(false);
      expect(cards.isLive(GUILD_ID, play.replyMessage.id)).toBe(true);
      expect(channel.messages).toEqual([]);
    });

    it('defers before resolving the track', async () => {
      resolver.manual = true;
      const interaction = playInteraction();

      const handled = handler.handle(interaction.asInteraction());
      await flush();

      expect(interaction.responses).toEqual([{ method: 'deferReply' }]);
      const call = resolver.calls[0];
      call?.deferred.resolve(call.result);
      await handled;
      expect(interaction.responses.map(({ method }) => method)).toEqual([
        'deferReply',
        'editReply',
      ]);
    });

    describe('arrival order', () => {
      it('hands play requests of a guild to the player in arrival order', async () => {
        const slow = Promise.withResolvers<undefined>();
        const first = playInteraction('aaaaaaaaaaa');
        first.acknowledgement = slow.promise;
        const second = playInteraction('bbbbbbbbbbb');

        const handled = [first, second].map((interaction) =>
          handler.handle(interaction.asInteraction()),
        );
        await flush();

        expect(second.responses).toEqual([{ method: 'deferReply' }]);
        expect(resolver.calls).toHaveLength(0);

        slow.resolve(undefined);
        await Promise.all(handled);

        expect(resolver.calls.map(({ request }) => request.query)).toEqual([
          trackUrl('aaaaaaaaaaa'),
          trackUrl('bbbbbbbbbbb'),
        ]);
        expect(registry.get(GUILD_ID)?.state).toMatchObject({ current: { id: 'aaaaaaaaaaa' } });
        expect(registry.get(GUILD_ID)?.upcoming.map(({ id }) => id)).toEqual(['bbbbbbbbbbb']);
      });

      it('does not hold up other guilds', async () => {
        const slow = Promise.withResolvers<undefined>();
        const first = playInteraction('aaaaaaaaaaa');
        first.acknowledgement = slow.promise;

        const handled = handler.handle(first.asInteraction());
        await handler.handle(playInteraction('bbbbbbbbbbb', OTHER_GUILD_ID).asInteraction());

        expect(resolver.calls.map(({ request }) => request.query)).toEqual([
          trackUrl('bbbbbbbbbbb'),
        ]);
        slow.resolve(undefined);
        await handled;
        expect(resolver.calls).toHaveLength(2);
      });

      it('passes the turn on when an acknowledgement fails', async () => {
        const failing = Promise.withResolvers<undefined>();
        const first = playInteraction('aaaaaaaaaaa');
        first.acknowledgement = failing.promise;
        const second = playInteraction('bbbbbbbbbbb');

        const handled = [first, second].map((interaction) =>
          handler.handle(interaction.asInteraction()),
        );
        await flush();
        failing.reject(new Error('Unknown interaction'));
        await Promise.all(handled);

        expect(resolver.calls.map(({ request }) => request.query)).toEqual([
          trackUrl('bbbbbbbbbbb'),
        ]);
        expect(registry.get(GUILD_ID)?.state).toMatchObject({ current: { id: 'bbbbbbbbbbb' } });

        await handler.handle(playInteraction('ccccccccccc').asInteraction());
        expect(resolver.calls).toHaveLength(2);
      });

      it('drops a command whose acknowledgement fails while it waits for its turn', async () => {
        const slow = Promise.withResolvers<undefined>();
        const failing = Promise.withResolvers<undefined>();
        const first = playInteraction('aaaaaaaaaaa');
        first.acknowledgement = slow.promise;
        const second = playInteraction('bbbbbbbbbbb');
        second.acknowledgement = failing.promise;

        const handled = [first, second].map((interaction) =>
          handler.handle(interaction.asInteraction()),
        );
        await flush();
        failing.reject(new Error('Unknown interaction'));
        await flush();
        slow.resolve(undefined);
        await Promise.all(handled);

        expect(resolver.calls.map(({ request }) => request.query)).toEqual([
          trackUrl('aaaaaaaaaaa'),
        ]);
      });
    });

    it('replies directly to commands that do not defer', async () => {
      const interaction = new FakeCommandInteraction('ping');

      await handler.handle(interaction.asInteraction());

      expect(interaction.responses).toEqual([
        { method: 'reply', options: { content: 'Pong! 🏓' } },
      ]);
      expect(recorded).toEqual(['ping']);
    });

    it.each(['play', 'playnext'] as const)(
      'refuses /%s privately, without deferring, outside a voice channel',
      async (name) => {
        const interaction = new FakeCommandInteraction(name, {
          options: { query: trackUrl('aaaaaaaaaaa') },
          voiceChannelId: null,
        });

        await handler.handle(interaction.asInteraction());

        expect(resolver.calls).toHaveLength(0);
        expect(interaction.responses).toEqual([
          {
            method: 'reply',
            options: { content: 'Join a voice channel first, then try again', flags: EPHEMERAL },
          },
        ]);
        expect(logger.contextOf('info', 'command refused')).toMatchObject({
          command: name,
          guildId: GUILD_ID,
          reason: 'Join a voice channel first, then try again',
        });
        expect(recorded).toEqual([name]);
      },
    );

    it('passes the requester and voice channel to the command', async () => {
      const seen: (string | undefined)[] = [];
      handlers.ping = {
        execute: ({ userId, voiceChannelId }) => {
          seen.push(userId, voiceChannelId);
          return { content: 'Pong! 🏓' };
        },
      };
      handler = new InteractionHandler({
        bot: () => BOT,
        cards,
        commands: new CommandRegistry(COMMAND_DEFINITIONS, handlers),
        logger,
        metrics: { recordCommand: () => undefined },
        playback: new PlaybackService(registry, resolver),
      });

      await handler.handle(new FakeCommandInteraction('ping').asInteraction());

      expect(seen).toEqual([USER_ID, VOICE_CHANNEL_ID]);
    });

    it('replaces the public placeholder with a private reply to a voice channel lost after deferring', async () => {
      const interaction = new FakeCommandInteraction('play', {
        options: { query: trackUrl('aaaaaaaaaaa') },
      });
      handlers.play = {
        defer: true,
        execute: () => {
          throw new NotInVoiceChannelError();
        },
      };
      handler = new InteractionHandler({
        bot: () => BOT,
        cards,
        commands: new CommandRegistry(COMMAND_DEFINITIONS, handlers),
        logger,
        metrics: { recordCommand: () => undefined },
        playback: new PlaybackService(registry, resolver),
      });

      await handler.handle(interaction.asInteraction());

      expect(interaction.responses).toEqual([
        { method: 'deferReply' },
        { method: 'deleteReply' },
        {
          method: 'followUp',
          options: { content: 'Join a voice channel first, then try again', flags: EPHEMERAL },
        },
      ]);
      expect(logger.contextOf('info', 'command rejected')?.err).toBeInstanceOf(
        NotInVoiceChannelError,
      );
    });

    it('replaces the public placeholder with a private reply to a failure after deferring', async () => {
      resolver.failWith = new TrackResolutionError('timed out');
      const interaction = playInteraction();

      await handler.handle(interaction.asInteraction());

      expect(interaction.responses).toEqual([
        { method: 'deferReply' },
        { method: 'deleteReply' },
        {
          method: 'followUp',
          options: {
            content: 'Something went wrong while searching for your song. Please try again later',
            flags: EPHEMERAL,
          },
        },
      ]);
      expect(logger.at('warn')).toContainEqual(
        expect.objectContaining({ message: 'command failed' }),
      );
    });

    it('says why a video cannot be played, as a rejected request', async () => {
      resolver.failWith = new TrackUnavailableError('age-restricted');
      const interaction = playInteraction();

      await handler.handle(interaction.asInteraction());

      expect(interaction.responses.at(-1)).toEqual({
        method: 'followUp',
        options: { content: 'I cannot play that video: it is age-restricted', flags: EPHEMERAL },
      });
      expect(logger.at('warn')).toEqual([]);
      expect(logger.contextOf('info', 'command rejected')?.err).toBeInstanceOf(
        TrackUnavailableError,
      );
    });

    it('edits the placeholder when Discord refuses to delete it', async () => {
      resolver.failWith = new TrackNotFoundError();
      const interaction = playInteraction();
      interaction.failDeletesWith = new Error('Unknown Message');

      await handler.handle(interaction.asInteraction());

      expect(interaction.responses).toEqual([
        { method: 'deferReply' },
        {
          method: 'editReply',
          options: {
            content: 'No YouTube video matches your search. Try other words, or paste a link',
          },
        },
      ]);
      expect(logger.contextOf('warn', 'failed to delete the public reply')?.err).toBe(
        interaction.failDeletesWith,
      );
    });

    it('logs a private reply that fails once the placeholder is deleted', async () => {
      resolver.failWith = new TrackNotFoundError();
      const interaction = playInteraction();
      const unknown = new Error('Unknown Webhook');
      const followUp = interaction.followUp.bind(interaction);
      interaction.followUp = (options) => {
        interaction.failResponsesWith = unknown;
        return followUp(options);
      };

      await expect(handler.handle(interaction.asInteraction())).resolves.toBeUndefined();

      expect(interaction.responses).toEqual([{ method: 'deferReply' }, { method: 'deleteReply' }]);
      expect(logger.contextOf('error', 'failed to respond to interaction')?.err).toBe(unknown);
    });

    it('logs unexpected errors and replies with a generic message', async () => {
      const boom = new Error('boom');
      handlers.ping = {
        execute: () => {
          throw boom;
        },
      };
      handler = new InteractionHandler({
        bot: () => BOT,
        cards,
        commands: new CommandRegistry(COMMAND_DEFINITIONS, handlers),
        logger,
        metrics: { recordCommand: () => undefined },
        playback: new PlaybackService(registry, resolver),
      });
      const interaction = new FakeCommandInteraction('ping');

      await handler.handle(interaction.asInteraction());

      expect(interaction.responses).toEqual([
        {
          method: 'reply',
          options: { content: 'Something went wrong. Please try again later', flags: EPHEMERAL },
        },
      ]);
      expect(logger.at('error')).toHaveLength(1);
      expect(logger.contextOf('error', 'command failed')?.err).toBe(boom);
    });

    it('passes integer options and reports positions outside the queue', async () => {
      await handler.handle(playInteraction().asInteraction());
      await handler.handle(playInteraction('bbbbbbbbbbb').asInteraction());
      await flush();
      const outside = new FakeCommandInteraction('remove', { options: { position: 2 } });
      const inside = new FakeCommandInteraction('remove', { options: { position: 1 } });

      await handler.handle(outside.asInteraction());
      await handler.handle(inside.asInteraction());

      expect(outside.responses).toEqual([
        {
          method: 'reply',
          options: {
            content: 'There is no song at that position. The queue has 1 song',
            flags: EPHEMERAL,
          },
        },
      ]);
      expect(logger.contextOf('info', 'command rejected')?.err).toBeInstanceOf(QueuePositionError);
      expect(inside.responses).toEqual([
        {
          method: 'reply',
          options: {
            embeds: [
              expect.objectContaining({
                description:
                  'Removed [Track bbbbbbbbbbb](https://www.youtube.com/watch?v=bbbbbbbbbbb) from the queue',
              }),
            ],
          },
        },
      ]);
      expect(recorded).toEqual(['play', 'play', 'remove', 'remove']);
    });

    it('reports an idle player for controls', async () => {
      const interaction = new FakeCommandInteraction('skip');

      await handler.handle(interaction.asInteraction());

      expect(interaction.responses).toEqual([
        {
          method: 'reply',
          options: {
            content: 'Nothing is playing right now. Use /play to start a song',
            flags: EPHEMERAL,
          },
        },
      ]);
    });

    it('rejects unknown commands without counting them', async () => {
      const interaction = new FakeCommandInteraction('volume');

      await handler.handle(interaction.asInteraction());

      expect(interaction.responses).toEqual([
        { method: 'reply', options: { content: 'Unknown command', flags: EPHEMERAL } },
      ]);
      expect(recorded).toEqual([]);
      expect(logger.contextOf('warn', 'unknown command')).toMatchObject({ command: 'volume' });
    });

    it('rejects commands outside a cached guild without running them', async () => {
      const interaction = new FakeCommandInteraction('play', {
        cached: false,
        guildId: null,
        options: { query: trackUrl('aaaaaaaaaaa') },
      });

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

    it('logs failed responses instead of rejecting', async () => {
      const interaction = new FakeCommandInteraction('ping');
      interaction.failResponsesWith = new Error('Unknown interaction');

      await expect(handler.handle(interaction.asInteraction())).resolves.toBeUndefined();

      expect(logger.at('error')).toHaveLength(1);
      expect(logger.contextOf('error', 'failed to respond to interaction')).toMatchObject({
        command: 'ping',
        err: interaction.failResponsesWith,
      });
    });

    it('sends no follow-up once the reply failed', async () => {
      resolver.alternatives = ALTERNATIVES;
      const search = new FakeCommandInteraction('play', { options: { query: 'never gonna' } });
      const { promise: acknowledged, resolve: acknowledge } = Promise.withResolvers<undefined>();
      search.acknowledgement = acknowledged;

      const handled = handler.handle(search.asInteraction());
      search.failResponsesWith = new Error('Unknown interaction');
      acknowledge(undefined);
      await handled;

      expect(search.responses).toEqual([{ method: 'deferReply' }]);
      expect(logger.at('error')).toHaveLength(1);
      expect(logger.contextOf('error', 'failed to respond to interaction')).toBeDefined();
    });

    it('does not resolve the track when the interaction cannot be deferred', async () => {
      const interaction = playInteraction();
      interaction.failResponsesWith = new Error('Unknown interaction');

      await expect(handler.handle(interaction.asInteraction())).resolves.toBeUndefined();

      expect(resolver.calls).toHaveLength(0);
      expect(logger.at('error').map(({ message }) => message)).toEqual([
        'command failed',
        'failed to respond to interaction',
      ]);
    });
  });
});
