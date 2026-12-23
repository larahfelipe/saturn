import { ComponentType, MessageFlags } from 'discord.js';
import type { APISelectMenuOption } from 'discord.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  EmptyPlaylistError,
  InvalidTrackUrlError,
  NoAudioFormatError,
  NoPreviousTrackError,
  NotInVoiceChannelError,
  NotListeningError,
  NotRequesterError,
  PlaybackCancelledError,
  PlayerUnavailableError,
  QueueFullError,
  QueuePositionError,
  RateLimitedError,
  RequestNotFoundError,
  SeekPositionError,
  SeekUnavailableError,
  TrackNotFoundError,
  TrackResolutionError,
  TrackUnavailableError,
  VoiceChannelUnusableError,
  VoiceConnectionError,
} from '../../../../src/application/errors.ts';
import { MAX_QUEUE_LENGTH } from '../../../../src/application/music/GuildPlayer.ts';
import { PlaybackService } from '../../../../src/application/music/PlaybackService.ts';
import { PlayerRegistry } from '../../../../src/application/music/PlayerRegistry.ts';
import { SearchCompletions } from '../../../../src/application/music/SearchCompletions.ts';
import {
  COMMAND_DEFINITIONS,
  MESSAGE_COMMAND_DEFINITIONS,
  PLAY_MESSAGE_COMMAND,
} from '../../../../src/infrastructure/discord/commandDefinitions.ts';
import type { CommandName } from '../../../../src/infrastructure/discord/commandDefinitions.ts';
import { CommandRegistry } from '../../../../src/infrastructure/discord/CommandRegistry.ts';
import {
  createCommandHandlers,
  createMessageCommandHandlers,
} from '../../../../src/infrastructure/discord/commands.ts';
import type { CommandHandler } from '../../../../src/infrastructure/discord/commands.ts';
import {
  InteractionHandler,
  userErrorMessage,
} from '../../../../src/infrastructure/discord/InteractionHandler.ts';
import { PlayerCardPresenter } from '../../../../src/infrastructure/discord/PlayerCardPresenter.ts';
import {
  FakeResolver,
  FakeVoiceConnector,
  flush,
  flushTimers,
  RecordingLogger,
  trackUrl,
} from '../../../fixtures/fakes.ts';
import {
  FakeAutocompleteInteraction,
  FakeButtonInteraction,
  FakeCardChannel,
  FakeCardMessage,
  FakeCommandInteraction,
  FakeMessageCommandInteraction,
  FakeOtherInteraction,
  FakeSelectInteraction,
  GUILD_ID,
  HEALTH,
  OTHER_GUILD_ID,
  TEXT_CHANNEL_ID,
  USER_ID,
  VOICE_CHANNEL_ID,
} from '../../../fixtures/interactions.ts';
import type {
  ButtonInteractionOptions,
  MessageCommandInteractionOptions,
  ResponseCall,
} from '../../../fixtures/interactions.ts';

const BOT = { avatarUrl: undefined, username: 'Saturn' };
const EPHEMERAL = MessageFlags.Ephemeral;
const COMPONENTS_V2 = MessageFlags.IsComponentsV2;
const ALTERNATIVES = [
  { artist: 'Rick Astley', durationMs: 61_000, title: 'Other', url: trackUrl('zzzzzzzzzzz') },
  { artist: undefined, durationMs: 0, title: 'Live one', url: trackUrl('yyyyyyyyyyy') },
];
const OTHER_USER_ID = '100000000000000002';
const STALE_CONTROL = 'This control is out of date. Use the latest player card or a slash command';

interface SentComponent {
  readonly custom_id: string;
  readonly options?: readonly APISelectMenuOption[];
  readonly type: ComponentType;
}

function componentOf(response: ResponseCall | undefined, type: ComponentType): SentComponent {
  const { components = [] } =
    response !== undefined && 'options' in response
      ? (response.options as { components?: readonly { components: SentComponent[] }[] })
      : {};
  const found = components.flatMap((row) => row.components).find((item) => item.type === type);
  if (found === undefined) throw new Error(`no component of type ${type}`);
  return found;
}

function optionsOf(response: ResponseCall | undefined): string {
  return response !== undefined && 'options' in response ? JSON.stringify(response.options) : '';
}

function pageButton(from: ResponseCall | undefined, label: string): FakeButtonInteraction {
  const { components = [] } = (from !== undefined && 'options' in from ? from.options : {}) as {
    components?: readonly { components: readonly { custom_id: string; label: string }[] }[];
  };
  const button = components.flatMap((row) => row.components).find((item) => item.label === label);
  if (button === undefined) throw new Error(`no ${label} button`);
  return new FakeButtonInteraction(button.custom_id, { voiceChannelId: null });
}

function pick(
  from: ResponseCall | undefined,
  value: string,
  ephemeral = false,
): FakeSelectInteraction {
  const { custom_id: customId, options = [] } = componentOf(from, ComponentType.StringSelect);
  return new FakeSelectInteraction(customId, [value], { ephemeral, options });
}

function playInteraction(id = 'aaaaaaaaaaa', guildId = GUILD_ID): FakeCommandInteraction {
  return new FakeCommandInteraction('play', { guildId, options: { query: trackUrl(id) } });
}

function playMessage(init: MessageCommandInteractionOptions = {}): FakeMessageCommandInteraction {
  return new FakeMessageCommandInteraction(PLAY_MESSAGE_COMMAND, {
    message: { content: `this one is great ${trackUrl('aaaaaaaaaaa')}` },
    ...init,
  });
}

function pressSimilar(init: ButtonInteractionOptions = {}): FakeButtonInteraction {
  return new FakeButtonInteraction(`player:similar:${GUILD_ID}`, init);
}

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
    resolver = new FakeResolver();
    voice = new FakeVoiceConnector();
    logger = new RecordingLogger();
    channel = new FakeCardChannel();
    cards = new PlayerCardPresenter({
      channels: (id) => (id === TEXT_CHANNEL_ID ? channel : undefined),
      logger,
      playback: {
        nowPlaying: (guildId) => playback.nowPlaying(guildId),
        upcoming: (guildId) => playback.upcoming(guildId),
      },
      updateDelayMs: 0,
    });
    registry = new PlayerRegistry({
      logger,
      observers: [cards],
      resolver,
      suggester: resolver,
      voice,
    });
    const playback = new PlaybackService(registry, resolver);
    recorded = [];
    handlers = {
      ...createCommandHandlers({
        bot: () => BOT,
        cards,
        completions: new SearchCompletions({ completer: resolver, logger }),
        definitions: COMMAND_DEFINITIONS,
        health: HEALTH,
        playback,
      }),
    };
    handler = new InteractionHandler({
      bot: () => BOT,
      cards,
      commands: new CommandRegistry(COMMAND_DEFINITIONS, handlers, {
        definitions: MESSAGE_COMMAND_DEFINITIONS,
        handlers: createMessageCommandHandlers({ cards, links: resolver, playback }),
      }),
      logger,
      metrics: {
        recordCommand: (name) => {
          recorded.push(name);
        },
      },
      playback,
    });
  });

  afterEach(() => {
    cards.dispose();
  });

  function upcomingIds(): string[] {
    return registry.get(GUILD_ID)?.upcoming.map(({ id }) => id) ?? [];
  }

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
      expect(upcomingIds()).toEqual(['bbbbbbbbbbb']);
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

  describe('autocomplete', () => {
    it.each(['play', 'playnext'])(
      'offers the text as typed, then YouTube completions, for /%s',
      async (command) => {
        resolver.completions = ['never gonna give you up', 'NEVER GONNA', 'rick roll'];
        const interaction = new FakeAutocompleteInteraction(command, {
          name: 'query',
          value: ' Never Gonna ',
        });

        await handler.handle(interaction.asInteraction());

        expect(interaction.responses).toEqual([
          [
            { name: 'Never Gonna', value: 'Never Gonna' },
            { name: 'never gonna give you up', value: 'never gonna give you up' },
            { name: 'rick roll', value: 'rick roll' },
          ],
        ]);
        expect(resolver.completed).toEqual(['never gonna']);
        expect(recorded).toEqual([]);
      },
    );

    it('offers the chapters of the current song for /seek', async () => {
      resolver.chapters = [
        { startMs: 0, title: 'Intro' },
        { startMs: 40_000, title: 'Harbor Lights' },
      ];
      await handler.handle(playInteraction().asInteraction());
      await flush();
      const interaction = new FakeAutocompleteInteraction('seek', {
        name: 'position',
        value: 'harb',
      });

      await handler.handle(interaction.asInteraction());

      expect(interaction.responses).toEqual([[{ name: '0:40 · Harbor Lights', value: '0:40' }]]);
    });

    it('offers no choices for a command without suggestions', async () => {
      const interaction = new FakeAutocompleteInteraction('loop', { name: 'mode', value: 'tr' });

      await handler.handle(interaction.asInteraction());

      expect(interaction.responses).toEqual([[]]);
    });

    it('offers no choices outside a server', async () => {
      const interaction = new FakeAutocompleteInteraction(
        'play',
        { name: 'query', value: 'queen' },
        { cached: false, guildId: null },
      );

      await handler.handle(interaction.asInteraction());

      expect(interaction.responses).toEqual([[]]);
      expect(resolver.completed).toEqual([]);
    });

    it('offers no choices when finding them fails', async () => {
      const cause = new Error('boom');
      handler = new InteractionHandler({
        bot: () => BOT,
        cards,
        commands: new CommandRegistry(COMMAND_DEFINITIONS, {
          ...handlers,
          play: { ...handlers.play, autocomplete: () => Promise.reject(cause) },
        }),
        logger,
        metrics: { recordCommand: () => undefined },
        playback: new PlaybackService(registry, resolver),
      });
      const interaction = new FakeAutocompleteInteraction('play', { name: 'query', value: 'q' });

      await handler.handle(interaction.asInteraction());

      expect(interaction.responses).toEqual([[]]);
      expect(logger.contextOf('error', 'autocomplete failed')).toEqual({
        command: 'play',
        err: cause,
        guildId: GUILD_ID,
        interactionId: interaction.id,
      });
    });

    it('logs instead of rejecting when Discord refuses the choices', async () => {
      const interaction = new FakeAutocompleteInteraction('play', { name: 'query', value: 'q' });
      interaction.failResponsesWith = new Error('Unknown interaction');

      await expect(handler.handle(interaction.asInteraction())).resolves.toBeUndefined();

      expect(logger.at('warn').map(({ message }) => message)).toEqual([
        'failed to respond to autocomplete',
      ]);
      expect(logger.at('error')).toEqual([]);
    });
  });

  describe('buttons on replies sent before the player card', () => {
    beforeEach(async () => {
      await handler.handle(playInteraction('aaaaaaaaaaa').asInteraction());
      await handler.handle(playInteraction('bbbbbbbbbbb').asInteraction());
      await handler.handle(playInteraction('ccccccccccc', OTHER_GUILD_ID).asInteraction());
      await flush();
      recorded = [];
    });

    it.each([
      ['pause', 'Playback paused ⏸️'],
      ['unpause', 'Playback resumed ▶️'],
      ['skip', 'Song skipped ⏭️'],
      ['stop', 'Playback stopped 🛑'],
    ])('runs %s on the guild player with an ephemeral reply', async (control, message) => {
      if (control === 'unpause') registry.get(GUILD_ID)?.pause();
      const interaction = new FakeButtonInteraction(`${control}_${GUILD_ID}`);

      await handler.handle(interaction.asInteraction());

      expect(interaction.responses).toEqual([
        { method: 'reply', options: { content: message, flags: EPHEMERAL } },
      ]);
      expect(registry.get(OTHER_GUILD_ID)?.state).toMatchObject({
        current: { id: 'ccccccccccc' },
        status: 'playing',
      });
      expect(recorded).toEqual([]);
    });

    it.each([
      ['pause', 'The song is already paused. Use /resume to continue'],
      ['unpause', 'The song is already playing'],
    ])('says privately that %s has nothing to do', async (control, message) => {
      if (control === 'pause') registry.get(GUILD_ID)?.pause();
      const interaction = new FakeButtonInteraction(`${control}_${GUILD_ID}`);

      await handler.handle(interaction.asInteraction());

      expect(interaction.responses).toEqual([
        { method: 'reply', options: { content: message, flags: EPHEMERAL } },
      ]);
      expect(registry.get(GUILD_ID)?.state.status).toBe(control === 'pause' ? 'paused' : 'playing');
    });

    it('applies the control to the guild player', async () => {
      await handler.handle(new FakeButtonInteraction(`pause_${GUILD_ID}`).asInteraction());
      expect(registry.get(GUILD_ID)?.state.status).toBe('paused');

      await handler.handle(new FakeButtonInteraction(`skip_${GUILD_ID}`).asInteraction());
      await flush();
      expect(registry.get(GUILD_ID)?.state).toMatchObject({ current: { id: 'bbbbbbbbbbb' } });

      await handler.handle(new FakeButtonInteraction(`stop_${GUILD_ID}`).asInteraction());
      expect(registry.get(GUILD_ID)).toBeUndefined();
      expect(registry.get(OTHER_GUILD_ID)).toBeDefined();
    });

    it.each([
      ['another voice channel', '200000000000000002'],
      ['no voice channel', null],
    ])('refuses members in %s', async (_, channelId) => {
      const interaction = new FakeButtonInteraction(`stop_${GUILD_ID}`, {
        voiceChannelId: channelId,
      });

      await handler.handle(interaction.asInteraction());

      expect(interaction.responses).toEqual([
        {
          method: 'reply',
          options: { content: 'You need to be in my voice channel to do that', flags: EPHEMERAL },
        },
      ]);
      expect(registry.get(GUILD_ID)?.state.status).toBe('playing');
      expect(logger.contextOf('info', 'command rejected')).toMatchObject({ control: 'stop' });
    });

    it('reports controls on a guild without a player', async () => {
      const idleGuildId = '111111111111111111';
      const interaction = new FakeButtonInteraction(`skip_${idleGuildId}`, {
        guildId: idleGuildId,
      });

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

    it.each([
      ['targets another guild', `stop_${OTHER_GUILD_ID}`],
      ['is malformed', 'stop'],
      ['names an unsupported control', `volume_${GUILD_ID}`],
    ])('rejects an ID that %s but still acknowledges it', async (_, customId) => {
      const interaction = new FakeButtonInteraction(customId);

      await handler.handle(interaction.asInteraction());

      expect(interaction.responses).toEqual([
        {
          method: 'reply',
          options: {
            content: STALE_CONTROL,
            flags: EPHEMERAL,
          },
        },
      ]);
      expect(registry.get(GUILD_ID)?.state.status).toBe('playing');
      expect(registry.get(OTHER_GUILD_ID)?.state.status).toBe('playing');
      expect(logger.contextOf('warn', 'rejected playback control')).toMatchObject({
        customId,
        guildId: GUILD_ID,
      });
    });

    it('rejects controls from outside a guild', async () => {
      const interaction = new FakeButtonInteraction(`stop_${GUILD_ID}`, { guildId: null });

      await handler.handle(interaction.asInteraction());

      expect(interaction.responses).toHaveLength(1);
      expect(registry.get(GUILD_ID)?.state.status).toBe('playing');
    });

    it('answers privately when a control fails unexpectedly', async () => {
      const boom = new Error('boom');
      vi.spyOn(cards, 'isLive').mockImplementation(() => {
        throw boom;
      });
      const interaction = new FakeButtonInteraction(`pause_${GUILD_ID}`);

      await handler.handle(interaction.asInteraction());

      expect(interaction.responses).toEqual([
        {
          method: 'reply',
          options: { content: 'Something went wrong. Please try again later', flags: EPHEMERAL },
        },
      ]);
      expect(logger.contextOf('error', 'interaction failed')?.err).toBe(boom);
    });

    it('logs instead of rejecting when the apology cannot be sent either', async () => {
      vi.spyOn(cards, 'isLive').mockImplementation(() => {
        throw new Error('boom');
      });
      const interaction = new FakeButtonInteraction(`pause_${GUILD_ID}`);
      interaction.failResponsesWith = new Error('Unknown interaction');

      await expect(handler.handle(interaction.asInteraction())).resolves.toBeUndefined();

      expect(interaction.responses).toEqual([]);
      expect(logger.contextOf('error', 'failed to respond to interaction')?.err).toBe(
        interaction.failResponsesWith,
      );
    });
  });

  describe('player card buttons', () => {
    let card: FakeCardMessage;

    beforeEach(async () => {
      const first = playInteraction('aaaaaaaaaaa');
      await handler.handle(first.asInteraction());
      await handler.handle(playInteraction('bbbbbbbbbbb').asInteraction());
      await handler.handle(playInteraction('ccccccccccc').asInteraction());
      await flushTimers();
      card = first.replyMessage;
      card.edits.length = 0;
      recorded = [];
    });

    function press(action: string, init: ButtonInteractionOptions = {}): FakeButtonInteraction {
      return new FakeButtonInteraction(`player:${action}:${GUILD_ID}`, {
        messageId: card.id,
        ...init,
      });
    }

    it.each([
      ['pause', ['Resume', `paused by <@${USER_ID}>`]],
      ['loop', ['Loop: Queue', `<@${USER_ID}> set the loop to queue`]],
      ['autoplay', ['Autoplay: On', `<@${USER_ID}> turned autoplay on`]],
      ['shuffle', [`shuffled by <@${USER_ID}>`]],
    ])('updates the card in place for %s', async (action, shown) => {
      const interaction = press(action);

      await handler.handle(interaction.asInteraction());
      await flushTimers();

      expect(interaction.responses).toEqual([
        { method: 'update', options: expect.objectContaining({ flags: COMPONENTS_V2 }) as unknown },
      ]);
      for (const text of shown) expect(optionsOf(interaction.responses[0])).toContain(text);
      expect(card.edits).toEqual([]);
      expect(recorded).toEqual([]);
    });

    it('resumes paused playback from the card', async () => {
      await handler.handle(press('pause').asInteraction());
      const interaction = press('resume');

      await handler.handle(interaction.asInteraction());

      expect(registry.get(GUILD_ID)?.state.status).toBe('playing');
      expect(optionsOf(interaction.responses[0])).toContain(`resumed by <@${USER_ID}>`);
    });

    it('cycles the loop from the card', async () => {
      await handler.handle(press('loop').asInteraction());
      await handler.handle(press('loop').asInteraction());
      expect(registry.get(GUILD_ID)?.nowPlaying?.loop).toBe('track');

      await handler.handle(press('loop').asInteraction());
      expect(registry.get(GUILD_ID)?.nowPlaying?.loop).toBe('off');
    });

    it('turns autoplay on and off from the card', async () => {
      await handler.handle(press('autoplay').asInteraction());
      expect(registry.get(GUILD_ID)?.nowPlaying?.autoplay).toBe(true);

      const interaction = press('autoplay');
      await handler.handle(interaction.asInteraction());
      expect(registry.get(GUILD_ID)?.nowPlaying?.autoplay).toBe(false);
      expect(optionsOf(interaction.responses[0])).toContain('Autoplay: Off');
    });

    it('acknowledges a skip and replaces the card with the next track', async () => {
      const interaction = press('skip');

      await handler.handle(interaction.asInteraction());
      await flushTimers();

      expect(interaction.responses).toEqual([{ method: 'deferUpdate' }]);
      expect(registry.get(GUILD_ID)?.nowPlaying?.track.id).toBe('bbbbbbbbbbb');
      expect(card.deleted).toBe(true);
      expect(channel.messages).toHaveLength(1);
      expect(JSON.stringify(channel.messages[0]?.payload)).toContain(
        `<@${USER_ID}> skipped “Track aaaaaaaaaaa”`,
      );
    });

    it('acknowledges going back and replaces the card with the previous track', async () => {
      await handler.handle(press('skip').asInteraction());
      await flushTimers();
      const [next] = channel.messages;
      const interaction = new FakeButtonInteraction(`player:previous:${GUILD_ID}`, {
        messageId: next?.id ?? '',
      });

      await handler.handle(interaction.asInteraction());
      await flushTimers();

      expect(interaction.responses).toEqual([{ method: 'deferUpdate' }]);
      expect(registry.get(GUILD_ID)?.nowPlaying?.track.id).toBe('aaaaaaaaaaa');
      expect(registry.get(GUILD_ID)?.upcoming.map(({ id }) => id)).toEqual([
        'bbbbbbbbbbb',
        'ccccccccccc',
      ]);
      expect(next?.deleted).toBe(true);
      expect(channel.messages).toHaveLength(2);
      expect(JSON.stringify(channel.messages[1]?.payload)).toContain(
        `<@${USER_ID}> went back a song`,
      );
    });

    it('says privately when no song played before', async () => {
      const interaction = press('previous');

      await handler.handle(interaction.asInteraction());
      await flushTimers();

      expect(interaction.responses).toEqual([
        {
          method: 'reply',
          options: { content: 'There is no previous song to go back to', flags: EPHEMERAL },
        },
      ]);
      expect(logger.contextOf('info', 'command rejected')).toMatchObject({ control: 'previous' });
      expect(registry.get(GUILD_ID)?.nowPlaying?.track.id).toBe('aaaaaaaaaaa');
      expect(card.edits).toEqual([]);
    });

    it('acknowledges a stop and turns the card into a summary', async () => {
      const interaction = press('stop');

      await handler.handle(interaction.asInteraction());
      await flushTimers();

      expect(interaction.responses).toEqual([{ method: 'deferUpdate' }]);
      expect(registry.get(GUILD_ID)).toBeUndefined();
      expect(JSON.stringify(card.edits.at(-1))).toContain(`Stopped by <@${USER_ID}>.`);
    });

    it('shows the queue privately to anyone', async () => {
      const interaction = press('queue', { voiceChannelId: null });

      await handler.handle(interaction.asInteraction());

      expect(interaction.responses).toEqual([
        {
          method: 'reply',
          options: {
            embeds: [expect.objectContaining({ footer: expect.anything() as unknown })],
            flags: EPHEMERAL,
          },
        },
      ]);
      expect(optionsOf(interaction.responses[0])).toContain('Track bbbbbbbbbbb');
    });

    it('confirms privately a control pressed on a message that is no longer the card', async () => {
      const interaction = press('shuffle', { messageId: 'older-card' });

      await handler.handle(interaction.asInteraction());

      expect(interaction.responses).toEqual([
        { method: 'reply', options: { content: 'Queue shuffled 🔀', flags: EPHEMERAL } },
      ]);
    });

    it('reports privately what it could not do', async () => {
      await handler.handle(press('skip').asInteraction());
      await handler.handle(press('skip').asInteraction());
      await flushTimers();
      const shuffle = press('shuffle', { messageId: channel.messages.at(-1)?.id ?? '' });
      const outsider = press('pause', { voiceChannelId: null });

      await handler.handle(shuffle.asInteraction());
      await handler.handle(outsider.asInteraction());

      expect(shuffle.responses).toEqual([
        { method: 'reply', options: { content: 'The queue is empty', flags: EPHEMERAL } },
      ]);
      expect(outsider.responses).toEqual([
        {
          method: 'reply',
          options: { content: 'You need to be in my voice channel to do that', flags: EPHEMERAL },
        },
      ]);
    });

    it.each(['loop', 'autoplay'])('refuses %s when nothing plays', async (action) => {
      const idleGuildId = '111111111111111111';
      const interaction = new FakeButtonInteraction(`player:${action}:${idleGuildId}`, {
        guildId: idleGuildId,
      });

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

    it('edits the card itself when updating it through the press failed', async () => {
      const interaction = press('pause');
      interaction.failResponsesWith = new Error('Unknown interaction');

      await handler.handle(interaction.asInteraction());
      await flushTimers();

      expect(logger.contextOf('error', 'failed to respond to interaction')).toMatchObject({
        err: interaction.failResponsesWith,
      });
      expect(JSON.stringify(card.edits.at(-1))).toContain(`paused by <@${USER_ID}>`);
    });
  });

  describe('ended card buttons', () => {
    let ended: FakeCardMessage;

    beforeEach(async () => {
      await handler.handle(playInteraction('aaaaaaaaaaa').asInteraction());
      await handler.handle(playInteraction('bbbbbbbbbbb').asInteraction());
      await vi.waitFor(() => {
        if (voice.lastSession?.playbacks.length !== 1) throw new Error('first song not playing');
      });
      voice.lastSession?.current?.finish();
      await vi.waitFor(() => {
        if (voice.lastSession?.playbacks.length !== 2 || channel.messages.length !== 1) {
          throw new Error('second song not shown');
        }
      });
      voice.lastSession?.current?.finish();
      ended = await vi.waitFor(() => {
        const [card] = channel.messages;
        const offers = optionsOf({ method: 'editReply', options: card?.edits.at(-1) });
        if (card === undefined || !offers.includes(`player:replay:${GUILD_ID}`)) {
          throw new Error('no ended card');
        }
        return card;
      });
      resolver.calls.length = 0;
      voice.calls.length = 0;
    });

    function press(action: string, init: ButtonInteractionOptions = {}): FakeButtonInteraction {
      const interaction = new FakeButtonInteraction(`player:${action}:${GUILD_ID}`, {
        messageId: ended.id,
        userId: OTHER_USER_ID,
        ...init,
      });
      interaction.replyMessage = new FakeCardMessage('new-card');
      return interaction;
    }

    it('plays the session again in a reply that becomes the new card', async () => {
      const interaction = press('replay');

      await handler.handle(interaction.asInteraction());
      await flushTimers();

      expect(interaction.responses).toEqual([
        { method: 'deferReply' },
        {
          method: 'editReply',
          options: expect.objectContaining({ flags: COMPONENTS_V2 }) as unknown,
        },
      ]);
      expect(cards.isLive(GUILD_ID, 'new-card')).toBe(true);
      expect(registry.get(GUILD_ID)?.nowPlaying?.track).toMatchObject({
        id: 'aaaaaaaaaaa',
        requestedBy: OTHER_USER_ID,
      });
      expect(upcomingIds()).toEqual(['bbbbbbbbbbb']);
      expect(voice.calls[0]?.target).toEqual({ channelId: VOICE_CHANNEL_ID, guildId: GUILD_ID });
      expect(optionsOf({ method: 'editReply', options: ended.edits.at(-1) })).not.toContain(
        'custom_id',
      );
      expect(recorded).toEqual(['play', 'play']);
    });

    it('keeps the vibe going with a song like the last one, and autoplay on', async () => {
      resolver.suggestions = [
        { artist: undefined, durationMs: 200_000, title: 'Like it', url: trackUrl('sssssssssss') },
      ];
      const interaction = press('radio');

      await handler.handle(interaction.asInteraction());
      await flushTimers();

      expect(resolver.suggested.map(({ id }) => id)).toEqual(['bbbbbbbbbbb']);
      expect(cards.isLive(GUILD_ID, 'new-card')).toBe(true);
      expect(registry.get(GUILD_ID)?.nowPlaying).toMatchObject({
        autoplay: true,
        track: { id: 'sssssssssss', requestedBy: OTHER_USER_ID },
      });
      expect(optionsOf(interaction.responses[1])).toContain(
        `Picked by autoplay, turned on by <@${OTHER_USER_ID}>`,
      );
    });

    it('answers a press on the card after a new session started as out of date', async () => {
      await handler.handle(press('replay').asInteraction());
      await flushTimers();
      const late = press('radio');

      await handler.handle(late.asInteraction());

      expect(late.responses).toEqual([
        { method: 'reply', options: { content: STALE_CONTROL, flags: EPHEMERAL } },
      ]);
      expect(resolver.suggested).toEqual([]);
    });

    it('answers a press on another message as out of date', async () => {
      const interaction = press('replay', { messageId: 'older-card' });

      await handler.handle(interaction.asInteraction());

      expect(interaction.responses).toEqual([
        { method: 'reply', options: { content: STALE_CONTROL, flags: EPHEMERAL } },
      ]);
      expect(resolver.calls).toEqual([]);
    });

    it('asks a member outside voice to join first, before answering publicly', async () => {
      const interaction = press('replay', { voiceChannelId: null });

      await handler.handle(interaction.asInteraction());

      expect(interaction.responses).toEqual([
        {
          method: 'reply',
          options: { content: 'Join a voice channel first, then try again', flags: EPHEMERAL },
        },
      ]);
      expect(registry.get(GUILD_ID)).toBeUndefined();
    });

    it('tells the second of two quick presses privately that music is already playing', async () => {
      const first = press('replay');
      const second = press('replay', { userId: USER_ID });

      await Promise.all(
        [first, second].map((interaction) => handler.handle(interaction.asInteraction())),
      );
      await flushTimers();

      expect(second.responses).toEqual([
        { method: 'deferReply' },
        { method: 'deleteReply' },
        {
          method: 'followUp',
          options: {
            content: 'Music is already playing. Use /play to add a song',
            flags: EPHEMERAL,
          },
        },
      ]);
      expect(registry.get(GUILD_ID)?.nowPlaying?.track.requestedBy).toBe(OTHER_USER_ID);
      expect(upcomingIds()).toEqual(['bbbbbbbbbbb']);
    });

    it('says privately when YouTube Music has no new song like the last one', async () => {
      resolver.suggestions = [];
      const interaction = press('radio');

      await handler.handle(interaction.asInteraction());

      expect(interaction.responses).toEqual([
        { method: 'deferReply' },
        { method: 'deleteReply' },
        {
          method: 'followUp',
          options: {
            content: 'YouTube Music has no new songs like the last one right now',
            flags: EPHEMERAL,
          },
        },
      ]);
      expect(voice.calls).toEqual([]);
      expect(cards.endedSession(GUILD_ID, ended.id)).toBeDefined();
    });
  });

  describe('request replies', () => {
    let queued: FakeCommandInteraction;

    beforeEach(async () => {
      await handler.handle(playInteraction('aaaaaaaaaaa').asInteraction());
      resolver.alternatives = ALTERNATIVES;
      queued = new FakeCommandInteraction('play', { options: { query: 'never gonna' } });
      await handler.handle(queued.asInteraction());
      resolver.alternatives = undefined;
      await flushTimers();
    });

    function undo(userId = USER_ID): FakeButtonInteraction {
      const { custom_id: customId } = componentOf(queued.responses[1], ComponentType.Button);
      return new FakeButtonInteraction(customId, { messageId: 'reply-message', userId });
    }

    it('lets the requester undo a queued song', async () => {
      const interaction = undo();

      await handler.handle(interaction.asInteraction());

      expect(interaction.responses).toEqual([
        {
          method: 'update',
          options: {
            components: [],
            embeds: [
              expect.objectContaining({
                description: `<@${USER_ID}> removed [Track unknown](${trackUrl('unknown')}) from the queue`,
              }),
            ],
          },
        },
      ]);
      expect(upcomingIds()).toEqual([]);
    });

    it('refuses Undo from anyone else, and once the song is gone', async () => {
      const outsider = undo(OTHER_USER_ID);
      await handler.handle(outsider.asInteraction());
      await handler.handle(undo().asInteraction());
      const late = undo();

      await handler.handle(late.asInteraction());

      expect(outsider.responses).toEqual([
        {
          method: 'reply',
          options: {
            content: 'Only the member who added this song can change it',
            flags: EPHEMERAL,
          },
        },
      ]);
      expect(late.responses).toEqual([
        {
          method: 'reply',
          options: { content: 'That song is no longer in the queue', flags: EPHEMERAL },
        },
      ]);
      expect(logger.contextOf('info', 'command rejected')).toMatchObject({ control: 'undo' });
    });

    it('swaps the queued song for another result, offering the replaced one back', async () => {
      const interaction = pick(queued.responses[1], trackUrl('zzzzzzzzzzz'));

      await handler.handle(interaction.asInteraction());

      expect(interaction.responses).toEqual([
        { method: 'deferUpdate' },
        {
          method: 'editReply',
          options: {
            components: [
              expect.objectContaining({ type: ComponentType.ActionRow }),
              expect.objectContaining({ type: ComponentType.ActionRow }),
            ],
            embeds: [
              expect.objectContaining({
                author: { name: 'Queued' },
                description:
                  'Added to the queue by <@100000000000000001> at position 1\nStarts in about 4 minutes',
                title: 'Track zzzzzzzzzzz',
              }),
            ],
          },
        },
      ]);
      const offered = componentOf(interaction.responses[1], ComponentType.StringSelect).options;
      expect(offered?.map(({ value }) => value)).toEqual([
        trackUrl('unknown'),
        trackUrl('yyyyyyyyyyy'),
      ]);
      expect(componentOf(interaction.responses[1], ComponentType.Button).custom_id).toBe(
        componentOf(queued.responses[1], ComponentType.Button).custom_id,
      );
      expect(upcomingIds()).toEqual(['zzzzzzzzzzz']);
      expect(resolver.calls.at(-1)?.request).toEqual({
        query: trackUrl('zzzzzzzzzzz'),
        requestedBy: USER_ID,
      });
    });

    it('reports privately a swap it could not make', async () => {
      resolver.failWith = new TrackUnavailableError('private');
      const failed = pick(queued.responses[1], trackUrl('zzzzzzzzzzz'));
      await handler.handle(failed.asInteraction());
      resolver.failWith = undefined;
      const outsider = new FakeSelectInteraction(failed.customId, [trackUrl('zzzzzzzzzzz')], {
        options: failed.component.options,
        userId: OTHER_USER_ID,
      });

      await handler.handle(outsider.asInteraction());

      expect(failed.responses).toEqual([
        { method: 'deferUpdate' },
        {
          method: 'followUp',
          options: { content: 'I cannot play that video: it is private', flags: EPHEMERAL },
        },
      ]);
      expect(optionsOf(outsider.responses[1])).toContain(
        'Only the member who added this song can change it',
      );
      expect(upcomingIds()).toEqual(['unknown']);
    });

    it('rejects request components used in another server', async () => {
      const undoId = componentOf(queued.responses[1], ComponentType.Button).custom_id;
      const picker = componentOf(queued.responses[1], ComponentType.StringSelect);
      const press = new FakeButtonInteraction(undoId, { guildId: OTHER_GUILD_ID });
      const picked = new FakeSelectInteraction(picker.custom_id, [trackUrl('zzzzzzzzzzz')], {
        guildId: OTHER_GUILD_ID,
        options: picker.options ?? [],
      });

      await handler.handle(press.asInteraction());
      await handler.handle(picked.asInteraction());

      for (const interaction of [press, picked]) {
        expect(interaction.responses).toEqual([
          {
            method: 'reply',
            options: {
              content: STALE_CONTROL,
              flags: EPHEMERAL,
            },
          },
        ]);
      }
      expect(upcomingIds()).toEqual(['unknown']);
    });

    it('rejects a pick the picker did not offer, before any lookup', async () => {
      const lookups = resolver.calls.length;
      const interaction = pick(queued.responses[1], 'https://example.com/elsewhere');

      await handler.handle(interaction.asInteraction());

      expect(interaction.responses).toEqual([
        {
          method: 'reply',
          options: {
            content: STALE_CONTROL,
            flags: EPHEMERAL,
          },
        },
      ]);
      expect(resolver.calls).toHaveLength(lookups);
      expect(logger.contextOf('warn', 'rejected request change')).toBeDefined();
    });

    it('offers the other results privately after the card of a search that started', async () => {
      await handler.handle(new FakeButtonInteraction(`player:stop:${GUILD_ID}`).asInteraction());
      resolver.alternatives = ALTERNATIVES;
      const search = new FakeCommandInteraction('play', { options: { query: 'never gonna' } });

      await handler.handle(search.asInteraction());
      await flushTimers();

      expect(search.responses.map(({ method }) => method)).toEqual([
        'deferReply',
        'editReply',
        'followUp',
      ]);
      expect(search.responses[2]).toEqual({
        method: 'followUp',
        options: {
          components: [expect.objectContaining({ type: ComponentType.ActionRow })],
          content: 'Not the song you wanted? Pick another result.',
          flags: EPHEMERAL,
        },
      });

      const interaction = pick(search.responses[2], trackUrl('zzzzzzzzzzz'), true);
      await handler.handle(interaction.asInteraction());
      await flush();

      expect(interaction.responses).toEqual([
        { method: 'deferUpdate' },
        {
          method: 'editReply',
          options: {
            components: [expect.objectContaining({ type: ComponentType.ActionRow })],
            content: `Swapped for [Track zzzzzzzzzzz](${trackUrl('zzzzzzzzzzz')})`,
          },
        },
      ]);
      expect(registry.get(GUILD_ID)?.nowPlaying?.track.id).toBe('zzzzzzzzzzz');
      expect(upcomingIds()).toEqual([]);
    });
  });

  describe('similar songs', () => {
    beforeEach(async () => {
      await handler.handle(playInteraction('aaaaaaaaaaa').asInteraction());
      await handler.handle(playInteraction('bbbbbbbbbbb').asInteraction());
      await flushTimers();
      resolver.suggestions = ['bbbbbbbbbbb', 'ccccccccccc', 'ddddddddddd'].map((id) => ({
        artist: 'Rick Astley',
        durationMs: 213_000,
        title: `Track ${id}`,
        url: trackUrl(id),
      }));
    });

    it('offers songs like the current one privately, and queues the ones picked', async () => {
      const press = pressSimilar();

      await handler.handle(press.asInteraction());

      expect(press.responses).toEqual([
        { method: 'deferReply', options: { flags: EPHEMERAL } },
        {
          method: 'editReply',
          options: {
            components: [expect.objectContaining({ type: ComponentType.ActionRow })],
            content: 'Songs like **Track aaaaaaaaaaa** on YouTube Music:',
          },
        },
      ]);
      expect(resolver.suggested.map(({ id }) => id)).toEqual(['aaaaaaaaaaa']);
      const picker = componentOf(press.responses[1], ComponentType.StringSelect);
      expect(picker.custom_id).toBe(`similar:${GUILD_ID}`);
      expect(picker.options?.map(({ value }) => value)).toEqual([
        trackUrl('ccccccccccc'),
        trackUrl('ddddddddddd'),
      ]);

      const first = pick(press.responses[1], trackUrl('ccccccccccc'), true);
      await handler.handle(first.asInteraction());
      const last = pick(first.responses[1], trackUrl('ddddddddddd'), true);
      await handler.handle(last.asInteraction());

      expect(first.responses).toEqual([
        { method: 'deferUpdate' },
        {
          method: 'editReply',
          options: {
            components: [expect.objectContaining({ type: ComponentType.ActionRow })],
            content:
              'Added **Track ccccccccccc** to the queue at position 2\nStarts in about 7 minutes',
          },
        },
      ]);
      expect(last.responses[1]).toEqual({
        method: 'editReply',
        options: {
          components: [],
          content:
            'Added **Track ddddddddddd** to the queue at position 3\nStarts in about 11 minutes',
        },
      });
      expect(upcomingIds()).toEqual(['bbbbbbbbbbb', 'ccccccccccc', 'ddddddddddd']);
      expect(resolver.calls.at(-1)?.request).toEqual({
        playlistLimit: MAX_QUEUE_LENGTH,
        query: trackUrl('ddddddddddd'),
        requestedBy: USER_ID,
      });
    });

    it('starts a song picked after playback ended, with a new card', async () => {
      const press = pressSimilar();
      await handler.handle(press.asInteraction());
      await handler.handle(new FakeCommandInteraction('stop').asInteraction());
      await flushTimers();
      const posted = channel.messages.length;

      const picked = pick(press.responses[1], trackUrl('ccccccccccc'), true);
      await handler.handle(picked.asInteraction());
      await flushTimers();

      expect(optionsOf(picked.responses[1])).toContain('Playing **Track ccccccccccc**');
      expect(channel.messages).toHaveLength(posted + 1);
      expect(JSON.stringify(channel.messages.at(-1)?.payload)).toContain('Track ccccccccccc');
    });

    it('answers privately when there is nothing to suggest', async () => {
      resolver.suggestions = [];
      const empty = pressSimilar();
      const idleGuildId = '111111111111111111';
      const idle = new FakeButtonInteraction(`player:similar:${idleGuildId}`, {
        guildId: idleGuildId,
      });

      await handler.handle(empty.asInteraction());
      await handler.handle(idle.asInteraction());

      expect(empty.responses[1]).toEqual({
        method: 'editReply',
        options: { content: 'YouTube Music has no new songs like this one right now' },
      });
      expect(idle.responses[1]).toEqual({
        method: 'editReply',
        options: { content: 'Nothing is playing right now. Use /play to start a song' },
      });
      expect(resolver.suggested).toHaveLength(1);
    });

    it('reports privately why it could not suggest songs', async () => {
      const outsider = pressSimilar({ voiceChannelId: null });
      await handler.handle(outsider.asInteraction());
      const failure = new TrackResolutionError('timed out');
      resolver.suggestFailWith = failure;
      const failed = pressSimilar();

      await handler.handle(failed.asInteraction());

      expect(optionsOf(outsider.responses[1])).toContain(
        'You need to be in my voice channel to do that',
      );
      expect(failed.responses[1]).toEqual({
        method: 'editReply',
        options: {
          content: 'Something went wrong while looking for similar songs. Please try again later',
        },
      });
      expect(logger.contextOf('warn', 'suggestions failed')).toMatchObject({ err: failure });
      expect(resolver.suggested).toHaveLength(1);
    });

    it('does not ask YouTube when the press cannot be acknowledged', async () => {
      const press = pressSimilar();
      press.acknowledgement = Promise.reject(new Error('Unknown interaction'));

      await handler.handle(press.asInteraction());

      expect(resolver.suggested).toHaveLength(0);
      expect(logger.contextOf('error', 'failed to respond to interaction')).toBeDefined();
    });

    it('rejects a pick from another server or one it did not offer, before any lookup', async () => {
      const press = pressSimilar();
      await handler.handle(press.asInteraction());
      const { options = [] } = componentOf(press.responses[1], ComponentType.StringSelect);
      const lookups = resolver.calls.length;
      const elsewhere = new FakeSelectInteraction(
        `similar:${GUILD_ID}`,
        [trackUrl('ccccccccccc')],
        {
          ephemeral: true,
          guildId: OTHER_GUILD_ID,
          options,
        },
      );
      const unoffered = pick(press.responses[1], trackUrl('bbbbbbbbbbb'), true);

      await handler.handle(elsewhere.asInteraction());
      await handler.handle(unoffered.asInteraction());

      for (const interaction of [elsewhere, unoffered]) {
        expect(interaction.responses).toEqual([
          {
            method: 'reply',
            options: {
              content: STALE_CONTROL,
              flags: EPHEMERAL,
            },
          },
        ]);
      }
      expect(resolver.calls).toHaveLength(lookups);
      expect(logger.contextOf('warn', 'rejected suggestion')).toBeDefined();
    });

    it('reports privately a pick it could not queue and keeps the picker', async () => {
      const press = pressSimilar();
      await handler.handle(press.asInteraction());
      resolver.failWith = new TrackUnavailableError('private');

      const picked = pick(press.responses[1], trackUrl('ccccccccccc'), true);
      await handler.handle(picked.asInteraction());

      expect(picked.responses).toEqual([
        { method: 'deferUpdate' },
        {
          method: 'followUp',
          options: { content: 'I cannot play that video: it is private', flags: EPHEMERAL },
        },
      ]);
      expect(upcomingIds()).toEqual(['bbbbbbbbbbb']);
    });
  });

  describe('queue pages', () => {
    beforeEach(async () => {
      const player = registry.acquire(GUILD_ID);
      for (let index = 0; index < 12; index++) {
        const query = trackUrl(`track${String(index).padStart(6, '0')}`);
        await player.play({
          next: false,
          query,
          requestedBy: USER_ID,
          voiceChannelId: VOICE_CHANNEL_ID,
        });
      }
      await flushTimers();
    });

    it('turns the pages of the queue in place, for anyone', async () => {
      const command = new FakeCommandInteraction('queue', { voiceChannelId: null });
      await handler.handle(command.asInteraction());
      const next = pageButton(command.responses[0], 'Next page');

      await handler.handle(next.asInteraction());
      const previous = pageButton(next.responses[0], 'Previous page');
      await handler.handle(previous.asInteraction());

      expect(optionsOf(command.responses[0])).toContain('Page 1/2');
      expect(next.customId).toBe(`queue:2:${GUILD_ID}`);
      expect(next.responses).toEqual([
        {
          method: 'update',
          options: {
            components: [expect.objectContaining({ type: ComponentType.ActionRow })],
            embeds: [
              expect.objectContaining({
                footer: { text: 'Page 2/2 · 11 songs · 39:03 total' },
              }),
            ],
          },
        },
      ]);
      expect(optionsOf(next.responses[0])).toContain('Track track000011');
      expect(previous.customId).toBe(`queue:1:${GUILD_ID}`);
      expect(optionsOf(previous.responses[0])).toContain('Page 1/2');
    });

    it('shows a queue that ended or shrank as it is now', async () => {
      const command = new FakeCommandInteraction('queue');
      await handler.handle(command.asInteraction());
      const shrunk = pageButton(command.responses[0], 'Next page');
      const ended = pageButton(command.responses[0], 'Next page');
      registry.get(GUILD_ID)?.clear();

      await handler.handle(shrunk.asInteraction());
      registry.get(GUILD_ID)?.stop();
      await handler.handle(ended.asInteraction());

      expect(shrunk.responses).toEqual([
        {
          method: 'update',
          options: {
            components: [],
            embeds: [
              expect.objectContaining({ footer: { text: 'Page 1/1 · 0 songs · 0:00 total' } }),
            ],
          },
        },
      ]);
      expect(ended.responses).toEqual([
        {
          method: 'update',
          options: { components: [], content: 'The queue is empty', embeds: [] },
        },
      ]);
    });

    it('rejects page buttons used in another server', async () => {
      const press = new FakeButtonInteraction(`queue:2:${GUILD_ID}`, { guildId: OTHER_GUILD_ID });

      await handler.handle(press.asInteraction());

      expect(press.responses).toEqual([
        {
          method: 'reply',
          options: {
            content: STALE_CONTROL,
            flags: EPHEMERAL,
          },
        },
      ]);
    });

    it('logs a page it could not show', async () => {
      const failure = new Error('Unknown interaction');
      const press = new FakeButtonInteraction(`queue:2:${GUILD_ID}`);
      press.failResponsesWith = failure;

      await handler.handle(press.asInteraction());

      expect(press.responses).toEqual([]);
      expect(logger.contextOf('error', 'failed to respond to interaction')).toMatchObject({
        err: failure,
      });
    });
  });

  it('ignores interactions it does not route', async () => {
    const interaction = new FakeOtherInteraction();

    await handler.handle(interaction.asInteraction());

    expect(interaction.responses).toEqual([]);
    expect(logger.entries).toEqual([]);
  });
});

describe(userErrorMessage, () => {
  it.each([
    [
      new InvalidTrackUrlError(),
      'That is not a YouTube video or playlist link. Check the link, or search by name',
    ],
    [
      new TrackNotFoundError(),
      'No YouTube video matches your search. Try other words, or paste a link',
    ],
    [new NoAudioFormatError(), 'No suitable audio track was found for this video'],
    [new TrackUnavailableError('private'), 'I cannot play that video: it is private'],
    [
      new TrackUnavailableError('region-blocked'),
      'I cannot play that video: it is blocked where I am',
    ],
    [
      new TrackResolutionError('timeout'),
      'Something went wrong while searching for your song. Please try again later',
    ],
    [new NotInVoiceChannelError(), 'Join a voice channel first, then try again'],
    [
      new VoiceConnectionError('lost'),
      'I could not join your voice channel. Please try again later',
    ],
    [
      new VoiceChannelUnusableError('stage'),
      'I cannot play in stage channels. Join a voice channel, then try again',
    ],
    [
      new VoiceChannelUnusableError('afk'),
      'I cannot play in the AFK channel. Join another voice channel, then try again',
    ],
    [new VoiceChannelUnusableError('full'), 'Your voice channel is full'],
    [
      new VoiceChannelUnusableError('missing-permissions'),
      'I need permission to connect and speak in your voice channel',
    ],
    [
      new QueueFullError(100),
      'The queue is full (100 songs). Remove a song, or wait for one to finish',
    ],
    [new QueuePositionError(0), 'The queue is empty'],
    [new QueuePositionError(3), 'There is no song at that position. The queue has 3 songs'],
    [new NotListeningError(), 'You need to be in my voice channel to do that'],
    [new NoPreviousTrackError(), 'There is no previous song to go back to'],
    [new RateLimitedError(1000), 'You are adding songs too quickly. Please try again in 1 second'],
    [new RateLimitedError(4200), 'You are adding songs too quickly. Please try again in 5 seconds'],
    [new PlaybackCancelledError(), 'Playback was stopped before your song could be added'],
    [new PlayerUnavailableError(), 'Saturn is shutting down. Please try again later'],
    [new RequestNotFoundError(), 'That song is no longer in the queue'],
    [new NotRequesterError(), 'Only the member who added this song can change it'],
    [new SeekPositionError(213_000), 'That is past the end of the song, which lasts 3:33'],
    [new SeekUnavailableError(), 'A live stream cannot jump to a time'],
    [new EmptyPlaylistError(), 'That playlist has no videos I can play'],
    [new Error('boom'), undefined],
    ['not an error', undefined],
  ])('maps %o', (error, message) => {
    expect(userErrorMessage(error)).toBe(message);
  });
});
