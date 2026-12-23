import { ButtonStyle, ComponentType, MessageFlags } from 'discord.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  NoPreviousTrackError,
  NotInVoiceChannelError,
  NotListeningError,
  NotRequesterError,
  QueuePositionError,
  SeekPositionError,
} from '../../../../src/application/errors.ts';
import { PlaybackService } from '../../../../src/application/music/PlaybackService.ts';
import { PlayerRegistry } from '../../../../src/application/music/PlayerRegistry.ts';
import {
  COMMAND_DEFINITIONS,
  MAX_QUERY_LENGTH,
  PLAY_MESSAGE_COMMAND,
} from '../../../../src/infrastructure/discord/commandDefinitions.ts';
import {
  chapterChoices,
  createCommandHandlers,
  createMessageCommandHandlers,
  helpEmbed,
  queryChoices,
  redundantMessage,
  runControl,
  unchangedMessage,
  withdrawRequest,
} from '../../../../src/infrastructure/discord/commands.ts';
import type {
  CommandContext,
  MessageCommandContext,
} from '../../../../src/infrastructure/discord/commands.ts';
import { HEALTH_INTRO } from '../../../../src/infrastructure/discord/healthPanel.ts';
import { PlayerCardPresenter } from '../../../../src/infrastructure/discord/PlayerCardPresenter.ts';
import type { Reply } from '../../../../src/infrastructure/discord/Reply.ts';
import {
  FakeResolver,
  FakeVoiceConnector,
  flush,
  flushTimers,
  RecordingLogger,
  trackUrl,
} from '../../../fixtures/fakes.ts';
import { FakeCardChannel, FakeCardMessage, HEALTH } from '../../../fixtures/interactions.ts';

const GUILD_ID = '123456789012345678';
const PLAYLIST_URL = 'https://www.youtube.com/playlist?list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI';
const TEXT_CHANNEL_ID = '400000000000000001';
const BOT = { avatarUrl: undefined, username: 'Saturn' };
const COMPLETIONS = {
  complete: (query: string): Promise<readonly string[]> =>
    Promise.resolve([`${query} lyrics`, query.toUpperCase(), `${query} live`]),
};
const CHAPTERS = [
  { startMs: 0, title: 'Intro' },
  { startMs: 40_000, title: 'Harbor Lights' },
  { startMs: 95_000, title: 'Outro' },
];
const ALTERNATIVES = [
  { artist: 'Rick Astley', durationMs: 61_000, title: 'Other', url: trackUrl('zzzzzzzzzzz') },
  { artist: undefined, durationMs: 0, title: 'Live one', url: trackUrl('yyyyyyyyyyy') },
];

interface ContextOverrides extends Partial<CommandContext> {
  readonly integers?: Readonly<Record<string, number>>;
  readonly query?: string;
}

function anyRequestId(action: 'swap' | 'undo'): string {
  const pattern = new RegExp(String.raw`^request:${action}:${GUILD_ID}:[\da-f-]{36}$`);
  return expect.stringMatching(pattern) as string;
}

function choice(value: string): { name: string; value: string } {
  return { name: value, value };
}

function contents(reply: Reply): string {
  return JSON.stringify(reply.card?.payload);
}

function context(overrides: ContextOverrides = {}): CommandContext {
  const { integers = {}, query = trackUrl('aaaaaaaaaaa'), ...rest } = overrides;
  return {
    channelId: TEXT_CHANNEL_ID,
    guildId: GUILD_ID,
    integerOption: (name) => integers[name],
    option: (name) => (name === 'query' ? query : undefined),
    userId: '42',
    voiceChannelId: 'voice-1',
    ...rest,
  };
}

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

describe('command handlers', () => {
  let channel: FakeCardChannel;
  let cards: PlayerCardPresenter;
  let resolver: FakeResolver;
  let voice: FakeVoiceConnector;
  let registry: PlayerRegistry;
  let playback: PlaybackService;
  let handlers: ReturnType<typeof createCommandHandlers>;

  beforeEach(() => {
    channel = new FakeCardChannel();
    cards = new PlayerCardPresenter({
      channels: (id) => (id === TEXT_CHANNEL_ID ? channel : undefined),
      logger: new RecordingLogger(),
      playback: {
        nowPlaying: (guildId) => playback.nowPlaying(guildId),
        upcoming: (guildId) => playback.upcoming(guildId),
      },
      updateDelayMs: 0,
    });
    resolver = new FakeResolver();
    voice = new FakeVoiceConnector();
    registry = new PlayerRegistry({
      logger: new RecordingLogger(),
      observers: [cards],
      resolver,
      suggester: resolver,
      voice,
    });
    playback = new PlaybackService(registry, resolver);
    handlers = createCommandHandlers({
      bot: () => BOT,
      cards,
      completions: COMPLETIONS,
      definitions: COMMAND_DEFINITIONS,
      health: HEALTH,
      playback,
    });
  });

  afterEach(() => {
    cards.dispose();
  });

  function upcomingIds(): string[] {
    return playback.upcoming(GUILD_ID).map(({ id }) => id);
  }

  function seekTo(position: string, overrides: ContextOverrides = {}) {
    return handlers.seek.execute(
      context({ option: (name) => (name === 'position' ? position : undefined), ...overrides }),
    );
  }

  function positionChoices(value: string) {
    return handlers.seek.autocomplete?.({
      guildId: GUILD_ID,
      option: { name: 'position', value },
      userId: '42',
    });
  }

  /** Where each playback of the voice session started in its track. */
  function startsOf(): number[] {
    return voice.lastSession?.playbacks.map(({ startMs }) => startMs) ?? [];
  }

  async function playAndReply(): Promise<FakeCardMessage> {
    const reply = await handlers.play.execute(context());
    const message = new FakeCardMessage('reply', reply.card?.payload);
    reply.card?.settle(message);
    return message;
  }

  describe('play', () => {
    it('defers, then answers with the player card of the track that started', async () => {
      expect(handlers.play.defer).toBe(true);

      const reply = await handlers.play.execute(context());

      expect(reply.card?.payload.flags).toBe(MessageFlags.IsComponentsV2);
      expect(contents(reply)).toContain(
        '[Track aaaaaaaaaaa](https://www.youtube.com/watch?v=aaaaaaaaaaa)',
      );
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

    it('makes the reply the live card instead of posting another one', async () => {
      const reply = await playAndReply();
      await flushTimers();

      expect(cards.isLive(GUILD_ID, reply.id)).toBe(true);
      expect(channel.messages).toHaveLength(0);
    });

    it('posts the card in the channel of the play when the reply could not be sent', async () => {
      const reply = await handlers.play.execute(context());
      reply.card?.settle(undefined);
      await flushTimers();

      expect(channel.messages).toHaveLength(1);
      expect(cards.isLive(GUILD_ID, 'message-1')).toBe(true);
    });

    it('reports the queue position, when the song starts and Undo while a track plays', async () => {
      await playAndReply();

      const reply = await handlers.play.execute(context({ query: trackUrl('bbbbbbbbbbb') }));

      expect(reply.card).toBeUndefined();
      expect(reply.followUp).toBeUndefined();
      expect(reply.embeds).toEqual([
        expect.objectContaining({
          author: { name: 'Queued' },
          description: 'Added to the queue by <@42> at position 1\nStarts in about 4 minutes',
          title: 'Track bbbbbbbbbbb',
        }),
      ]);
      expect(reply.components).toEqual([
        {
          components: [
            expect.objectContaining({
              custom_id: anyRequestId('undo'),
              label: 'Undo',
              style: ButtonStyle.Secondary,
            }),
          ],
          type: ComponentType.ActionRow,
        },
      ]);
    });

    it('offers the other results of a search on the queued reply', async () => {
      await playAndReply();
      resolver.alternatives = ALTERNATIVES;

      const reply = await handlers.play.execute(context({ query: 'never gonna' }));

      const [picker, undo] = reply.components ?? [];
      expect(picker?.components).toEqual([
        expect.objectContaining({
          custom_id: anyRequestId('swap'),
          options: [
            { description: 'Rick Astley · 1:01', label: 'Other', value: trackUrl('zzzzzzzzzzz') },
            { description: 'Live', label: 'Live one', value: trackUrl('yyyyyyyyyyy') },
          ],
          type: ComponentType.StringSelect,
        }),
      ]);
      expect(undo?.components).toEqual([expect.objectContaining({ label: 'Undo' })]);
    });

    it('offers the other results privately after the card of a search that started', async () => {
      resolver.alternatives = ALTERNATIVES;

      const reply = await handlers.play.execute(context({ query: 'never gonna' }));

      expect(reply.card).toBeDefined();
      expect(reply.followUp).toEqual({
        components: [
          {
            components: [expect.objectContaining({ type: ComponentType.StringSelect })],
            type: ComponentType.ActionRow,
          },
        ],
        content: 'Not the song you wanted? Pick another result.',
        ephemeral: true,
      });
    });

    it('answers a playlist that started with the card, then what it queued', async () => {
      resolver.playlist = { ids: ['aaaaaaaaaaa', 'bbbbbbbbbbb'], title: 'Road trip' };

      const reply = await handlers.play.execute(context({ query: PLAYLIST_URL }));

      expect(reply.card).toBeDefined();
      expect(reply.components).toBeUndefined();
      expect(reply.embeds).toEqual([expect.objectContaining({ title: 'Track aaaaaaaaaaa' })]);
      expect(reply.followUp).toEqual({
        embeds: [
          expect.objectContaining({
            author: { name: 'Queued playlist' },
            description: `<@42> added 2 songs from [Road trip](${PLAYLIST_URL})`,
          }),
        ],
      });
      expect(upcomingIds()).toEqual(['bbbbbbbbbbb']);
    });

    it('reports where a queued playlist starts, without request buttons', async () => {
      await playAndReply();
      resolver.playlist = { ids: ['bbbbbbbbbbb', 'ccccccccccc'], title: 'Road trip' };

      const reply = await handlers.play.execute(context({ query: PLAYLIST_URL }));

      expect(reply.card).toBeUndefined();
      expect(reply.components).toBeUndefined();
      expect(reply.followUp).toBeUndefined();
      expect(reply.embeds).toEqual([
        expect.objectContaining({
          author: { name: 'Queued playlist' },
          description: `<@42> added 2 songs from [Road trip](${PLAYLIST_URL})\nThe first one is at position 1\nStarts in about 4 minutes`,
        }),
      ]);
      expect(upcomingIds()).toEqual(['bbbbbbbbbbb', 'ccccccccccc']);
    });

    it('follows a link that started without anything else', async () => {
      const reply = await handlers.play.execute(context());

      expect(reply.followUp).toBeUndefined();
      expect(reply.components).toBeUndefined();
    });

    it('rejects a missing URL without touching playback', async () => {
      const reply = await handlers.play.execute({ ...context(), option: () => undefined });

      expect(reply).toEqual({ content: 'Missing song query option', ephemeral: true });
      expect(registry.size).toBe(0);
    });

    it.each(['play', 'playnext'] as const)(
      'refuses /%s privately, before it is deferred, outside a voice channel',
      (name) => {
        expect(handlers[name].refuse?.(context({ voiceChannelId: undefined }))).toEqual({
          content: 'Join a voice channel first, then try again',
          ephemeral: true,
        });
        expect(handlers[name].refuse?.(context())).toBeUndefined();
      },
    );

    it('propagates playback errors to the interaction handler', async () => {
      await expect(handlers.play.execute(context({ voiceChannelId: undefined }))).rejects.toThrow(
        NotInVoiceChannelError,
      );
    });

    it.each(['play', 'playnext'] as const)(
      'rejects with /%s a query longer than Discord allows without touching playback',
      async (name) => {
        const longest = 'a'.repeat(MAX_QUERY_LENGTH);

        const reply = await handlers[name].execute(context({ query: `${longest}b` }));

        expect(reply).toEqual({
          content: `The song query can have at most ${MAX_QUERY_LENGTH} characters`,
          ephemeral: true,
        });
        expect(registry.size).toBe(0);
      },
    );

    it('completes nothing for text longer than a query can be', async () => {
      const complete = vi.spyOn(COMPLETIONS, 'complete');
      const typed = 'a'.repeat(MAX_QUERY_LENGTH + 1);

      const choices = await handlers.play.autocomplete?.({
        guildId: GUILD_ID,
        option: { name: 'query', value: ` ${typed} ` },
        userId: '42',
      });

      expect(choices).toEqual([]);
      expect(complete).not.toHaveBeenCalled();
    });

    it('completes the trimmed query as it is typed', async () => {
      const choices = await handlers.play.autocomplete?.({
        guildId: GUILD_ID,
        option: { name: 'query', value: ' daft punk ' },
        userId: '42',
      });

      expect(choices?.map(({ value }) => value)).toEqual([
        'daft punk',
        'daft punk lyrics',
        'daft punk live',
      ]);
    });
  });

  describe('playnext', () => {
    it('defers, then queues the track ahead of the others', async () => {
      expect(handlers.playnext.defer).toBe(true);
      await playAndReply();
      await handlers.play.execute(context({ query: trackUrl('bbbbbbbbbbb') }));

      const reply = await handlers.playnext.execute(context({ query: trackUrl('ccccccccccc') }));

      expect(reply).toEqual({
        components: [expect.objectContaining({ type: ComponentType.ActionRow })],
        embeds: [
          expect.objectContaining({
            description: 'Added to the queue by <@42> at position 1\nStarts in about 4 minutes',
          }),
        ],
      });
      expect(upcomingIds()).toEqual(['ccccccccccc', 'bbbbbbbbbbb']);
    });

    it('queues a playlist ahead of the others', async () => {
      await playAndReply();
      await handlers.play.execute(context({ query: trackUrl('bbbbbbbbbbb') }));
      resolver.playlist = { ids: ['ccccccccccc', 'ddddddddddd'] };

      const reply = await handlers.playnext.execute(context({ query: PLAYLIST_URL }));

      expect(reply.embeds).toEqual([
        expect.objectContaining({
          description: expect.stringContaining('The first one is at position 1') as string,
        }),
      ]);
      expect(upcomingIds()).toEqual(['ccccccccccc', 'ddddddddddd', 'bbbbbbbbbbb']);
    });

    it('rejects a missing URL without touching playback', async () => {
      const reply = await handlers.playnext.execute({ ...context(), option: () => undefined });

      expect(reply).toEqual({ content: 'Missing song query option', ephemeral: true });
      expect(registry.size).toBe(0);
    });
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
      await playAndReply();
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
      expect(upcomingIds()).toEqual(['bbbbbbbbbbb', 'ccccccccccc']);
    });

    it('queues a playlist link', async () => {
      resolver.playlist = { ids: ['aaaaaaaaaaa', 'bbbbbbbbbbb'], title: 'Road trip' };

      const reply = await playMessage.execute(messageContext({ text: PLAYLIST_URL }));

      expect(reply.followUp?.embeds).toEqual([
        expect.objectContaining({ author: { name: 'Queued playlist' } }),
      ]);
      expect(upcomingIds()).toEqual(['bbbbbbbbbbb']);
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

  describe('nowplaying', () => {
    it('reports an idle player', async () => {
      expect(await handlers.nowplaying.execute(context())).toEqual({
        content: 'Nothing is playing right now. Use /play to start a song',
        ephemeral: true,
      });
    });

    it('moves the live card to its reply, with the progress, for anyone', async () => {
      const first = await playAndReply();
      await flush();
      const session = voice.lastSession;
      if (session !== undefined) session.elapsedMs = 71_000;

      const reply = await handlers.nowplaying.execute(context({ voiceChannelId: undefined }));
      reply.card?.settle(new FakeCardMessage('nowplaying-reply'));

      expect(contents(reply)).toContain('━━━━━━●───────────── 1:11 / 3:33');
      expect(contents(reply)).toContain('Track aaaaaaaaaaa');
      expect(reply.embeds).toEqual([
        expect.objectContaining({ footer: { text: '━━━━━━●───────────── 1:11 / 3:33' } }),
      ]);
      expect(first.deleted).toBe(true);
      expect(cards.isLive(GUILD_ID, 'nowplaying-reply')).toBe(true);
    });

    it('shows the progress without a card when there is none to move', async () => {
      await playAndReply();
      cards.dispose();

      const reply = await handlers.nowplaying.execute(context());

      expect(reply).toEqual({
        embeds: [
          expect.objectContaining({
            description: 'Requested by <@42>',
            title: 'Track aaaaaaaaaaa',
          }),
        ],
      });
    });
  });

  describe('queue', () => {
    it('reports an empty queue while idle', async () => {
      expect(await handlers.queue.execute(context())).toEqual({
        content: 'The queue is empty',
        ephemeral: true,
      });
    });

    it('shows the requested page to anyone', async () => {
      for (let index = 0; index < 12; index++) {
        const id = `track${String(index).padStart(6, '0')}`;
        await handlers.play.execute(context({ query: trackUrl(id), userId: `user-${index}` }));
      }

      const reply = await handlers.queue.execute(
        context({ integers: { page: 2 }, voiceChannelId: undefined }),
      );

      expect(reply.embeds?.[0]?.description).toContain(
        '`11.` [Track track000011](https://www.youtube.com/watch?v=track000011)',
      );
      expect(reply.embeds?.[0]?.footer).toEqual({ text: 'Page 2/2 · 11 songs · 39:03 total' });
      expect(JSON.stringify(reply.components)).toContain(`"custom_id":"queue:1:${GUILD_ID}"`);
    });

    it('clamps the page to the queue', async () => {
      await handlers.play.execute(context());
      await handlers.play.execute(context({ query: trackUrl('bbbbbbbbbbb') }));

      const reply = await handlers.queue.execute(context({ integers: { page: 9 } }));

      expect(reply.embeds?.[0]?.footer).toEqual({ text: 'Page 1/1 · 1 song · 3:33 total' });
    });

    it('starts at the first page', async () => {
      await handlers.play.execute(context());
      await handlers.play.execute(context({ query: trackUrl('bbbbbbbbbbb') }));

      const reply = await handlers.queue.execute(context());

      expect(reply.embeds?.[0]?.footer).toEqual({ text: 'Page 1/1 · 1 song · 3:33 total' });
      expect(reply.components).toBeUndefined();
    });
  });

  describe('queue edits', () => {
    beforeEach(async () => {
      for (const id of ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc', 'ddddddddddd']) {
        await handlers.play.execute(context({ query: trackUrl(id) }));
      }
      await flush();
    });

    it('removes a song', async () => {
      const reply = await handlers.remove.execute(context({ integers: { position: 2 } }));

      expect(reply.embeds).toEqual([
        expect.objectContaining({
          description:
            'Removed [Track ccccccccccc](https://www.youtube.com/watch?v=ccccccccccc) from the queue',
        }),
      ]);
      expect(upcomingIds()).toEqual(['bbbbbbbbbbb', 'ddddddddddd']);
    });

    it('moves a song', async () => {
      const reply = await handlers.move.execute(context({ integers: { from: 3, to: 1 } }));

      expect(reply.embeds).toEqual([
        expect.objectContaining({
          description:
            'Moved [Track ddddddddddd](https://www.youtube.com/watch?v=ddddddddddd) to position 1',
        }),
      ]);
      expect(upcomingIds()).toEqual(['ddddddddddd', 'bbbbbbbbbbb', 'ccccccccccc']);
    });

    it('skips to a song', async () => {
      const reply = await handlers.skipto.execute(context({ integers: { position: 2 } }));
      await flush();

      expect(reply.embeds).toEqual([
        expect.objectContaining({
          description:
            'Skipped to [Track ccccccccccc](https://www.youtube.com/watch?v=ccccccccccc) ⏭️',
        }),
      ]);
      expect(registry.get(GUILD_ID)?.state).toMatchObject({ current: { id: 'ccccccccccc' } });
    });

    it('shuffles the queue', async () => {
      expect(await handlers.shuffle.execute(context())).toEqual({ content: 'Queue shuffled 🔀' });
      expect(upcomingIds().toSorted((a, b) => a.localeCompare(b))).toEqual([
        'bbbbbbbbbbb',
        'ccccccccccc',
        'ddddddddddd',
      ]);
    });

    it.each([
      ['track', 'Looping the current song 🔂'],
      ['queue', 'Looping the queue 🔁'],
      ['off', 'Loop disabled ➡️'],
    ] as const)('sets a %s loop', async (mode, content) => {
      const reply = await handlers.loop.execute(
        context({ option: (name) => (name === 'mode' ? mode : undefined) }),
      );

      expect(reply).toEqual({ content });
      expect(playback.nowPlaying(GUILD_ID)?.loop).toBe(mode);
    });

    it('rejects an unknown loop mode', async () => {
      const reply = await handlers.loop.execute(context({ option: () => 'forever' }));

      expect(reply).toEqual({ content: 'Missing loop mode option', ephemeral: true });
      expect(playback.nowPlaying(GUILD_ID)?.loop).toBe('off');
    });

    it("refuses a loop from members outside the bot's voice channel", () => {
      expect(() =>
        handlers.loop.execute(context({ option: () => 'queue', voiceChannelId: 'voice-other' })),
      ).toThrow(NotListeningError);
    });

    it.each([
      ['on', true, 'Autoplay enabled 📻 Songs like the last one will play once the queue ends'],
      ['off', false, 'Autoplay disabled'],
    ] as const)('turns autoplay %s', async (mode, enabled, content) => {
      const reply = await handlers.autoplay.execute(
        context({ option: (name) => (name === 'mode' ? mode : undefined) }),
      );

      expect(reply).toEqual({ content });
      expect(playback.nowPlaying(GUILD_ID)?.autoplay).toBe(enabled);
    });

    it('rejects an unknown autoplay mode', async () => {
      const reply = await handlers.autoplay.execute(context({ option: () => 'maybe' }));

      expect(reply).toEqual({ content: 'Missing autoplay mode option', ephemeral: true });
      expect(playback.nowPlaying(GUILD_ID)?.autoplay).toBe(false);
    });

    it('clears the queue, then reports it empty', async () => {
      expect(await handlers.clear.execute(context())).toEqual({ content: 'Queue cleared 🧹' });
      expect(upcomingIds()).toEqual([]);

      const empty = { content: 'The queue is empty', ephemeral: true };
      expect(await handlers.clear.execute(context())).toEqual(empty);
      expect(await handlers.shuffle.execute(context())).toEqual(empty);
    });

    it.each(['remove', 'move', 'skipto'] as const)(
      'rejects %s without its positions',
      async (name) => {
        const reply = await handlers[name].execute(context());

        expect(reply).toEqual({ content: 'Missing position option', ephemeral: true });
        expect(upcomingIds()).toHaveLength(3);
      },
    );

    it.each([
      ['remove', { position: 1 }],
      ['move', { from: 1, to: 2 }],
      ['skipto', { position: 1 }],
      ['shuffle', {}],
      ['clear', {}],
    ] as const)("refuses %s from members outside the bot's voice channel", (name, integers) => {
      expect(() =>
        handlers[name].execute(context({ integers, voiceChannelId: 'voice-other' })),
      ).toThrow(NotListeningError);
      expect(upcomingIds()).toEqual(['bbbbbbbbbbb', 'ccccccccccc', 'ddddddddddd']);
    });

    it('propagates positions outside the queue to the interaction handler', () => {
      expect(() => handlers.remove.execute(context({ integers: { position: 4 } }))).toThrow(
        QueuePositionError,
      );
    });
  });

  describe.each(['pause', 'resume', 'unpause', 'previous', 'skip', 'stop'] as const)(
    '%s',
    (name) => {
      it('reports an idle player privately', async () => {
        expect(await handlers[name].execute(context())).toEqual({
          content: 'Nothing is playing right now. Use /play to start a song',
          ephemeral: true,
        });
      });

      it("refuses members outside the bot's voice channel", async () => {
        await playAndReply();

        expect(() => handlers[name].execute(context({ voiceChannelId: 'voice-other' }))).toThrow(
          NotListeningError,
        );
        expect(registry.get(GUILD_ID)?.state.status).toBe('playing');
      });
    },
  );

  it.each(['resume', 'unpause'] as const)(
    'says privately that /%s has nothing to do while a song plays',
    async (name) => {
      await playAndReply();

      expect(await handlers[name].execute(context())).toEqual({
        content: 'The song is already playing',
        ephemeral: true,
      });
    },
  );

  it('says privately that the song is already paused', async () => {
    await playAndReply();
    await handlers.pause.execute(context());

    expect(await handlers.pause.execute(context())).toEqual({
      content: 'The song is already paused. Use /resume to continue',
      ephemeral: true,
    });
    expect(await handlers.resume.execute(context())).toEqual({ content: 'Playback resumed ▶️' });
  });

  it('refuses to go back before a song ended', async () => {
    await playAndReply();

    expect(() => handlers.previous.execute(context())).toThrow(NoPreviousTrackError);
    expect(registry.get(GUILD_ID)?.state).toMatchObject({ current: { id: 'aaaaaaaaaaa' } });
  });

  describe('seek', () => {
    beforeEach(() => {
      resolver.chapters = CHAPTERS;
    });

    it('jumps to a time in the current song', async () => {
      await playAndReply();

      expect(await seekTo('1:23')).toEqual({ content: 'Jumped to 1:23 ⏩' });
      await flush();

      expect(startsOf()).toEqual([0, 83_000]);
    });

    it('jumps to the first chapter whose title contains the text', async () => {
      await playAndReply();

      expect(await seekTo('harbor')).toEqual({ content: 'Jumped to 0:40 ⏩' });
      await flush();

      expect(startsOf()).toEqual([0, 40_000]);
    });

    it('explains how to write a position it cannot read', async () => {
      await playAndReply();

      const reply = await seekTo('chorus');

      expect(reply).toEqual({
        content: 'Use a time like 1:23 or 83, or pick one of the chapters',
        ephemeral: true,
      });
      expect(startsOf()).toEqual([0]);
    });

    it('refuses a time past the end of the song', async () => {
      await playAndReply();

      expect(() => seekTo('3:33')).toThrow(SeekPositionError);
    });

    it('reports an idle player', async () => {
      expect(await seekTo('1:00')).toEqual({
        content: 'Nothing is playing right now. Use /play to start a song',
        ephemeral: true,
      });
    });

    it("refuses members outside the bot's voice channel", async () => {
      await playAndReply();

      expect(() => seekTo('1:00', { voiceChannelId: 'voice-other' })).toThrow(NotListeningError);
      expect(startsOf()).toEqual([0]);
    });

    it('offers the chapters of the current song', async () => {
      expect(await positionChoices('')).toEqual([]);

      await playAndReply();

      expect(await positionChoices('tro')).toEqual([
        { name: '0:00 · Intro', value: '0:00' },
        { name: '1:35 · Outro', value: '1:35' },
      ]);
    });
  });

  it('reports an idle player for autoplay', async () => {
    expect(await handlers.autoplay.execute(context({ option: () => 'on' }))).toEqual({
      content: 'Nothing is playing right now. Use /play to start a song',
      ephemeral: true,
    });
  });

  it('reports an idle player for a loop', async () => {
    expect(await handlers.loop.execute(context({ option: () => 'track' }))).toEqual({
      content: 'Nothing is playing right now. Use /play to start a song',
      ephemeral: true,
    });
  });

  it('controls the guild playback', async () => {
    await playAndReply();
    await handlers.play.execute(context({ query: trackUrl('bbbbbbbbbbb') }));
    await flush();

    expect(await handlers.pause.execute(context())).toEqual({
      content: 'Playback paused ⏸️',
    });
    expect(registry.get(GUILD_ID)?.state.status).toBe('paused');
    expect(await handlers.unpause.execute(context())).toEqual({
      content: 'Playback resumed ▶️',
    });
    expect(await handlers.skip.execute(context())).toEqual({ content: 'Song skipped ⏭️' });
    await flush();
    expect(registry.get(GUILD_ID)?.state).toMatchObject({ current: { id: 'bbbbbbbbbbb' } });
    expect(await handlers.previous.execute(context())).toEqual({
      content: 'Went back a song ⏮️',
    });
    await flush();
    expect(registry.get(GUILD_ID)?.state).toMatchObject({ current: { id: 'aaaaaaaaaaa' } });
    expect(await handlers.stop.execute(context())).toEqual({
      content: 'Playback stopped 🛑',
    });
    expect(registry.size).toBe(0);
    expect(voice.lastSession?.destroyed).toBe(true);
  });

  it('answers ping', async () => {
    expect(await handlers.ping.execute(context())).toEqual({ content: 'Pong! 🏓' });
  });

  it('reports how Saturn is running', async () => {
    const reply = await handlers.health.execute(context({ voiceChannelId: undefined }));
    const [embed] = reply.embeds ?? [];

    expect(embed?.description).toBe(HEALTH_INTRO);
    expect(embed?.fields).toContainEqual({
      inline: true,
      name: 'Heartbeat latency',
      value: '37ms',
    });
    expect(embed?.fields).toContainEqual({ inline: true, name: 'Playing in', value: '2 servers' });
  });

  it("reports the song status of the member's voice channel", async () => {
    const checked: string[] = [];
    const withStatus = createCommandHandlers({
      bot: () => BOT,
      cards,
      completions: COMPLETIONS,
      definitions: COMMAND_DEFINITIONS,
      health: {
        ...HEALTH,
        statusChannel: (channelId) => {
          checked.push(channelId);
          return { canShowStatus: true };
        },
      },
      playback,
    });

    const reply = await withStatus.health.execute(context());

    expect(checked).toEqual(['voice-1']);
    expect(reply.embeds?.[0]?.fields).toContainEqual({
      name: 'Song in the channel status',
      value: 'Shown in <#voice-1>',
    });
  });

  it('groups the commands by what they are for', async () => {
    const reply = await handlers.help.execute(context());

    expect(reply.embeds?.[0]?.description).toBe(
      'Start with `/play` and a song name or a YouTube link, or pick **Apps → Play in Saturn** ' +
        'on a message with a YouTube link. Only members in my voice channel can control ' +
        "playback, with these commands or the player card's buttons.",
    );
    expect(reply.embeds?.[0]?.fields).toEqual([
      {
        name: 'Start music',
        value: [
          '`/play` · Play a YouTube video or playlist, or queue it',
          '`/playnext` · Queue a YouTube video or playlist ahead of the others',
        ].join('\n'),
      },
      {
        name: 'Control playback',
        value: [
          '`/pause` · Pause the currently playing song',
          '`/resume` or `/unpause` · Resume the paused song',
          '`/skip` · Skip the currently playing song',
          '`/previous` · Play the previous song again',
          '`/skipto` · Skip to a song in the queue',
          '`/seek` · Jump to a time or chapter of the current song',
          '`/stop` · Stop playback and clear the queue',
        ].join('\n'),
      },
      {
        name: 'Queue',
        value: [
          '`/nowplaying` · Show the currently playing song and its progress',
          '`/queue` · Show the songs in the queue',
          '`/remove` · Remove a song from the queue',
          '`/move` · Move a song to another queue position',
          '`/shuffle` · Shuffle the queue',
          '`/loop` · Repeat the current song or the whole queue',
          '`/autoplay` · Keep playing songs like the last one once the queue ends',
          '`/clear` · Remove every song from the queue, keeping the current one',
        ].join('\n'),
      },
      {
        name: 'Saturn',
        value: [
          '`/help` · Show what Saturn can do and how to start',
          '`/ping` · Check that Saturn responds',
          '`/health` · Show how Saturn is running',
        ].join('\n'),
      },
    ]);
  });
});

describe(helpEmbed, () => {
  it('names every command once', () => {
    const text = JSON.stringify(helpEmbed(BOT, COMMAND_DEFINITIONS).fields);

    for (const { name } of COMMAND_DEFINITIONS) {
      expect(text.split(`\`/${name}\``)).toHaveLength(2);
    }
  });

  it('lists a command no group names under More', () => {
    const extra = { ...COMMAND_DEFINITIONS[0], description: 'Something new', name: 'later' };

    const fields = helpEmbed(BOT, [extra] as unknown as typeof COMMAND_DEFINITIONS).fields;

    expect(fields).toEqual([{ name: 'More', value: '`/later` · Something new' }]);
  });

  it('lists an alias on its own line when the command it stands for is missing', () => {
    const unpause = COMMAND_DEFINITIONS.filter(({ name }) => name === 'unpause');

    expect(helpEmbed(BOT, unpause).fields).toEqual([
      { name: 'More', value: '`/unpause` · Resume the paused song (same as /resume)' },
    ]);
  });
});

describe(unchangedMessage, () => {
  const playing = { paused: false } as Parameters<typeof unchangedMessage>[1];

  it.each([
    [{ kind: 'shuffle' }, playing, 'The queue is empty'],
    [{ kind: 'skip' }, undefined, 'Nothing is playing right now. Use /play to start a song'],
    [{ kind: 'skip' }, playing, 'That cannot be done right now. Please try again in a moment'],
  ] as const)('explains why %o was refused', (control, current, message) => {
    expect(unchangedMessage(control, current)).toBe(message);
  });
});

describe(redundantMessage, () => {
  const playing = { paused: false } as Parameters<typeof redundantMessage>[1];
  const paused = { paused: true } as Parameters<typeof redundantMessage>[1];

  it.each([
    [{ kind: 'pause' }, paused, 'The song is already paused. Use /resume to continue'],
    [{ kind: 'resume' }, playing, 'The song is already playing'],
    [{ kind: 'pause' }, playing, undefined],
    [{ kind: 'resume' }, paused, undefined],
    [{ kind: 'resume' }, undefined, undefined],
    [{ kind: 'skip' }, playing, undefined],
  ] as const)('tells whether %o changes nothing', (control, before, message) => {
    expect(redundantMessage(control, before)).toBe(message);
  });
});

describe(queryChoices, () => {
  it('offers the text as typed first, then each completion once, whatever its case', () => {
    expect(queryChoices('Queen', ['queen', 'queen bohemian rhapsody', 'QUEEN'])).toEqual([
      choice('Queen'),
      choice('queen bohemian rhapsody'),
    ]);
  });

  it('offers only completions for blank text', () => {
    expect(queryChoices('', ['a', 'b'])).toEqual([choice('a'), choice('b')]);
  });

  it('leaves out text too long for a choice instead of cutting it', () => {
    const long = 'x'.repeat(101);

    expect(queryChoices(long, ['y'.repeat(100), long])).toEqual([choice('y'.repeat(100))]);
  });

  it('offers at most 25 choices', () => {
    const completions = Array.from({ length: 30 }, (_, index) => `song ${index}`);

    expect(queryChoices('song', completions)).toHaveLength(25);
  });
});

describe(chapterChoices, () => {
  it('offers every chapter as its time and title for blank text', () => {
    const chapters = [
      { startMs: 0, title: '' },
      { startMs: 3_723_000, title: 'Finale' },
    ];

    expect(chapterChoices(chapters, ' ')).toEqual([
      { name: '0:00', value: '0:00' },
      { name: '1:02:03 · Finale', value: '1:02:03' },
    ]);
  });

  it('matches the title whatever its case, or the start of the time', () => {
    const chapters = [
      { startMs: 0, title: 'Intro' },
      { startMs: 61_000, title: 'Verse' },
      { startMs: 125_000, title: 'Bridge to the INTRO' },
    ];

    expect(chapterChoices(chapters, 'intro').map(({ value }) => value)).toEqual(['0:00', '2:05']);
    expect(chapterChoices(chapters, '1:').map(({ value }) => value)).toEqual(['1:01']);
  });

  it('cuts a long title and offers at most 25 chapters', () => {
    const chapters = Array.from({ length: 30 }, (_, index) => ({
      startMs: index * 60_000,
      title: 'x'.repeat(120),
    }));

    const choices = chapterChoices(chapters, '');

    expect(choices).toHaveLength(25);
    expect(choices[0]?.name).toHaveLength(100);
    expect(choices[0]?.name.endsWith('x…')).toBe(true);
  });

  it('cuts a long title without splitting an emoji', () => {
    const [choice] = chapterChoices([{ startMs: 0, title: `${'x'.repeat(91)}🎵 and more` }], '');

    expect(choice?.name).toBe(`0:00 · ${'x'.repeat(91)}…`);
    expect(choice?.name.isWellFormed()).toBe(true);
  });
});

describe(runControl, () => {
  const member = { guildId: GUILD_ID, userId: '77', voiceChannelId: 'voice-1' };
  let cards: PlayerCardPresenter;
  let playback: PlaybackService;
  let card: FakeCardMessage;

  beforeEach(async () => {
    cards = new PlayerCardPresenter({
      channels: () => new FakeCardChannel(),
      logger: new RecordingLogger(),
      playback: {
        nowPlaying: (guildId) => playback.nowPlaying(guildId),
        upcoming: (guildId) => playback.upcoming(guildId),
      },
      updateDelayMs: 0,
    });
    const resolver = new FakeResolver();
    const registry = new PlayerRegistry({
      logger: new RecordingLogger(),
      observers: [cards],
      resolver,
      suggester: resolver,
      voice: new FakeVoiceConnector(),
    });
    playback = new PlaybackService(registry, resolver);
    const handlers = createCommandHandlers({
      bot: () => BOT,
      cards,
      completions: COMPLETIONS,
      definitions: COMMAND_DEFINITIONS,
      health: HEALTH,
      playback,
    });
    card = new FakeCardMessage('card');
    for (const id of ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc']) {
      const played = await handlers.play.execute(context({ query: trackUrl(id) }));
      played.card?.settle(card);
    }
    await flushTimers();
    card.edits.length = 0;
  });

  afterEach(() => {
    cards.dispose();
  });

  function lastEdit(message: FakeCardMessage): string {
    return JSON.stringify(message.edits.at(-1));
  }

  it.each([
    [{ kind: 'pause' } as const, 'paused by <@77>', 'paused'],
    [{ kind: 'loop', mode: 'queue' } as const, '<@77> set the loop to queue', 'playing'],
    [{ kind: 'shuffle' } as const, 'shuffled by <@77>', 'playing'],
    [{ kind: 'seek', positionMs: 83_000 } as const, '<@77> jumped to 1:23', 'playing'],
  ])('applies %o and credits the member on the card', async (control, note, status) => {
    expect(runControl({ cards, playback }, control, member)).toBe(true);
    await flushTimers();

    expect(playback.nowPlaying(GUILD_ID)?.paused).toBe(status === 'paused');
    expect(lastEdit(card)).toContain(note);
  });

  it('resumes playback', () => {
    playback.pause(GUILD_ID, 'voice-1');

    expect(runControl({ cards, playback }, { kind: 'resume' }, member)).toBe(true);
    expect(playback.nowPlaying(GUILD_ID)?.paused).toBe(false);
  });

  it('credits a skip on the card of the next track', async () => {
    expect(runControl({ cards, playback }, { kind: 'skip' }, member)).toBe(true);
    await flushTimers();

    expect(playback.nowPlaying(GUILD_ID)?.track.id).toBe('bbbbbbbbbbb');
    expect(cards.claim(GUILD_ID, { replace: true })?.payload).toSatisfy((payload) =>
      JSON.stringify(payload).includes('<@77> skipped “Track aaaaaaaaaaa”'),
    );
  });

  it('credits going back on the card of the previous track', async () => {
    runControl({ cards, playback }, { kind: 'skip' }, member);
    await flushTimers();

    expect(runControl({ cards, playback }, { kind: 'previous' }, member)).toBe(true);
    await flushTimers();

    expect(playback.nowPlaying(GUILD_ID)?.track.id).toBe('aaaaaaaaaaa');
    expect(playback.upcoming(GUILD_ID).map(({ id }) => id)).toEqual(['bbbbbbbbbbb', 'ccccccccccc']);
    expect(cards.claim(GUILD_ID, { replace: true })?.payload).toSatisfy((payload) =>
      JSON.stringify(payload).includes('<@77> went back a song'),
    );
  });

  it('credits a stop on the card that playback ended', async () => {
    expect(runControl({ cards, playback }, { kind: 'stop' }, member)).toBe(true);
    await flushTimers();

    expect(playback.nowPlaying(GUILD_ID)).toBeUndefined();
    expect(lastEdit(card)).toContain('Stopped by <@77>.');
  });

  it('credits nobody for a control that changed nothing', async () => {
    const elsewhere = { ...member, guildId: '111111111111111111' };

    expect(runControl({ cards, playback }, { kind: 'stop' }, elsewhere)).toBe(false);
    await flushTimers();

    expect(card.edits).toEqual([]);
    expect(playback.nowPlaying(GUILD_ID)?.track.id).toBe('aaaaaaaaaaa');
  });
});

describe(withdrawRequest, () => {
  const requester = { guildId: GUILD_ID, userId: '42', voiceChannelId: 'voice-1' };
  let cards: PlayerCardPresenter;
  let playback: PlaybackService;
  let card: FakeCardMessage;
  let requestIds: string[];

  beforeEach(async () => {
    cards = new PlayerCardPresenter({
      channels: () => new FakeCardChannel(),
      logger: new RecordingLogger(),
      playback: {
        nowPlaying: (guildId) => playback.nowPlaying(guildId),
        upcoming: (guildId) => playback.upcoming(guildId),
      },
      updateDelayMs: 0,
    });
    const resolver = new FakeResolver();
    playback = new PlaybackService(
      new PlayerRegistry({
        logger: new RecordingLogger(),
        observers: [cards],
        resolver,
        suggester: resolver,
        voice: new FakeVoiceConnector(),
      }),
      resolver,
    );
    requestIds = [];
    for (const id of ['aaaaaaaaaaa', 'bbbbbbbbbbb']) {
      const result = await playback.play({
        guildId: GUILD_ID,
        query: trackUrl(id),
        requestedBy: '42',
        voiceChannelId: 'voice-1',
      });
      requestIds.push(result.requestId);
    }
    card = new FakeCardMessage('card');
    cards.claim(GUILD_ID)?.settle(card);
    await flushTimers();
    card.edits.length = 0;
  });

  afterEach(() => {
    cards.dispose();
  });

  it('removes a queued request without a note on the card', async () => {
    const withdrawal = withdrawRequest({ cards, playback }, requestIds[1] ?? '', requester);
    await flushTimers();

    expect(withdrawal).toMatchObject({ playing: false, track: { id: 'bbbbbbbbbbb' } });
    expect(playback.upcoming(GUILD_ID)).toEqual([]);
    expect(card.edits).toHaveLength(1);
    expect(JSON.stringify(card.edits[0])).not.toContain('skipped');
  });

  it('credits the requester for skipping a request that was playing', async () => {
    const withdrawal = withdrawRequest({ cards, playback }, requestIds[0] ?? '', requester);
    await flushTimers();

    expect(withdrawal).toMatchObject({ playing: true, track: { id: 'aaaaaaaaaaa' } });
    expect(playback.nowPlaying(GUILD_ID)?.track.id).toBe('bbbbbbbbbbb');
    expect(cards.claim(GUILD_ID, { replace: true })?.payload).toSatisfy((payload) =>
      JSON.stringify(payload).includes('<@42> skipped “Track aaaaaaaaaaa”'),
    );
  });

  it('refuses anyone else and changes nothing', async () => {
    const someone = { ...requester, userId: '77' };

    expect(() => withdrawRequest({ cards, playback }, requestIds[0] ?? '', someone)).toThrow(
      NotRequesterError,
    );
    await flushTimers();

    expect(card.edits).toEqual([]);
    expect(playback.nowPlaying(GUILD_ID)?.track.id).toBe('aaaaaaaaaaa');
  });
});
