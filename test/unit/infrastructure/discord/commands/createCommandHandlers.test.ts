import { ButtonStyle, ComponentType, MessageFlags } from 'discord.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  NoPreviousTrackError,
  NotInVoiceChannelError,
  NotListeningError,
  QueuePositionError,
  RequestNotFoundError,
  SeekPositionError,
} from '../../../../../src/application/errors.ts';
import type { PlaybackService } from '../../../../../src/application/music/PlaybackService.ts';
import type { PlayerRegistry } from '../../../../../src/application/music/PlayerRegistry.ts';
import {
  COMMAND_DEFINITIONS,
  MAX_QUERY_LENGTH,
} from '../../../../../src/infrastructure/discord/commands/commandDefinitions.ts';
import { createCommandHandlers } from '../../../../../src/infrastructure/discord/commands/createCommandHandlers.ts';
import type { PlayerCardPresenter } from '../../../../../src/infrastructure/discord/presenters/PlayerCardPresenter.ts';
import {
  anyRequestId,
  commandWorld,
  COMPLETIONS,
  contents,
  context,
  playAndReply,
  PLAYLIST_URL,
  upcomingIds,
  viewControls,
  viewText,
} from '../../../../fixtures/commands.ts';
import type { ContextOverrides } from '../../../../fixtures/commands.ts';
import type { FakeResolver, FakeVoiceConnector } from '../../../../fixtures/fakes.ts';
import { flush, flushTimers, trackUrl } from '../../../../fixtures/fakes.ts';
import type { FakeCardChannel } from '../../../../fixtures/interactions.ts';
import { FakeCardMessage, GUILD_ID, HEALTH } from '../../../../fixtures/interactions.ts';

const CHAPTERS = [
  { startMs: 0, title: 'Intro' },
  { startMs: 40_000, title: 'Harbor Lights' },
  { startMs: 95_000, title: 'Outro' },
];
const ALTERNATIVES = [
  { artist: 'Rick Astley', durationMs: 61_000, title: 'Other', url: trackUrl('zzzzzzzzzzz') },
  { artist: undefined, durationMs: 0, title: 'Live one', url: trackUrl('yyyyyyyyyyy') },
];

describe('command handlers', () => {
  let channel: FakeCardChannel;
  let cards: PlayerCardPresenter;
  let resolver: FakeResolver;
  let voice: FakeVoiceConnector;
  let registry: PlayerRegistry;
  let playback: PlaybackService;
  let handlers: ReturnType<typeof createCommandHandlers>;

  beforeEach(() => {
    const world = commandWorld();
    ({ cards, channel, playback, registry, resolver, voice } = world);
    handlers = createCommandHandlers(world.dependencies);
  });

  afterEach(() => {
    cards.dispose();
  });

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
          author: { name: 'Now playing' },
          description: 'Requested by <@42>',
          title: 'Track aaaaaaaaaaa',
        }),
      ]);
      expect(voice.calls[0]?.target).toEqual({ channelId: 'voice-1', guildId: GUILD_ID });
    });

    it('makes the reply the live card instead of posting another one', async () => {
      const reply = await playAndReply(handlers);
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
      await playAndReply(handlers);

      const reply = await handlers.play.execute(context({ query: trackUrl('bbbbbbbbbbb') }));

      expect(reply.card).toBeUndefined();
      expect(reply.followUp).toBeUndefined();
      expect(viewText(reply)).toContain('Added to the queue · position 1');
      expect(viewText(reply)).toContain(`[Track bbbbbbbbbbb](${trackUrl('bbbbbbbbbbb')})`);
      expect(viewText(reply)).toContain('Starts in about 4 minutes\n-# Added by <@42>');
      expect(viewControls(reply)).toEqual([
        expect.objectContaining({
          custom_id: anyRequestId('undo'),
          label: 'Undo',
          style: ButtonStyle.Secondary,
        }),
      ]);
    });

    it('offers the other results of a search on the queued reply', async () => {
      await playAndReply(handlers);
      resolver.alternatives = ALTERNATIVES;

      const reply = await handlers.play.execute(context({ query: 'never gonna' }));

      expect(viewControls(reply)).toEqual([
        expect.objectContaining({
          custom_id: anyRequestId('swap'),
          options: [
            { description: 'Rick Astley · 1:01', label: 'Other', value: trackUrl('zzzzzzzzzzz') },
            { description: 'Live', label: 'Live one', value: trackUrl('yyyyyyyyyyy') },
          ],
          type: ComponentType.StringSelect,
        }),
        expect.objectContaining({ label: 'Undo' }),
      ]);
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
      expect(viewText(reply.followUp)).toBe(
        `-# 🎶 Playlist added to the queue\n### [Road trip](${PLAYLIST_URL})\n2 songs\n-# Added by <@42>`,
      );
      expect(upcomingIds(playback)).toEqual(['bbbbbbbbbbb']);
    });

    it('reports where a queued playlist starts, without request buttons', async () => {
      await playAndReply(handlers);
      resolver.playlist = { ids: ['bbbbbbbbbbb', 'ccccccccccc'], title: 'Road trip' };

      const reply = await handlers.play.execute(context({ query: PLAYLIST_URL }));

      expect(reply.card).toBeUndefined();
      expect(viewControls(reply)).toEqual([]);
      expect(reply.followUp).toBeUndefined();
      expect(viewText(reply)).toBe(
        `-# 🎶 Playlist added to the queue · from position 1\n### [Road trip](${PLAYLIST_URL})\n2 songs\nStarts in about 4 minutes\n-# Added by <@42>`,
      );
      expect(upcomingIds(playback)).toEqual(['bbbbbbbbbbb', 'ccccccccccc']);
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
      await playAndReply(handlers);
      await handlers.play.execute(context({ query: trackUrl('bbbbbbbbbbb') }));

      const reply = await handlers.playnext.execute(context({ query: trackUrl('ccccccccccc') }));

      expect(viewText(reply)).toContain('Added to the queue · position 1');
      expect(viewText(reply)).toContain('Starts in about 4 minutes');
      expect(viewControls(reply)).toEqual([expect.objectContaining({ label: 'Undo' })]);
      expect(upcomingIds(playback)).toEqual(['ccccccccccc', 'bbbbbbbbbbb']);
    });

    it('queues a playlist ahead of the others', async () => {
      await playAndReply(handlers);
      await handlers.play.execute(context({ query: trackUrl('bbbbbbbbbbb') }));
      resolver.playlist = { ids: ['ccccccccccc', 'ddddddddddd'] };

      const reply = await handlers.playnext.execute(context({ query: PLAYLIST_URL }));

      expect(viewText(reply)).toContain('Playlist added to the queue · from position 1');
      expect(upcomingIds(playback)).toEqual(['ccccccccccc', 'ddddddddddd', 'bbbbbbbbbbb']);
    });

    it('rejects a missing URL without touching playback', async () => {
      const reply = await handlers.playnext.execute({ ...context(), option: () => undefined });

      expect(reply).toEqual({ content: 'Missing song query option', ephemeral: true });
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
      const first = await playAndReply(handlers);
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
      await playAndReply(handlers);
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

      expect(viewText(reply)).toContain(
        '`11.` [Track track000011](https://www.youtube.com/watch?v=track000011)',
      );
      expect(viewText(reply)).toContain('Page 2/2 · 11 songs · 39:03 total');
      expect(JSON.stringify(reply.view)).toContain(`"custom_id":"queue:1:${GUILD_ID}"`);
    });

    it('clamps the page to the queue', async () => {
      await handlers.play.execute(context());
      await handlers.play.execute(context({ query: trackUrl('bbbbbbbbbbb') }));

      const reply = await handlers.queue.execute(context({ integers: { page: 9 } }));

      expect(viewText(reply)).toContain('Page 1/1 · 1 song · 3:33 total');
    });

    it('starts at the first page', async () => {
      await handlers.play.execute(context());
      await handlers.play.execute(context({ query: trackUrl('bbbbbbbbbbb') }));

      const reply = await handlers.queue.execute(context());

      expect(viewText(reply)).toContain('Page 1/1 · 1 song · 3:33 total');
      expect(viewControls(reply)).toEqual([]);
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
      const reply = await handlers.remove.execute(context({ strings: { position: '2' } }));

      expect(viewText(reply)).toBe(
        'Removed [Track ccccccccccc](https://www.youtube.com/watch?v=ccccccccccc) from the queue',
      );
      expect(upcomingIds(playback)).toEqual(['bbbbbbbbbbb', 'ddddddddddd']);
    });

    it('moves a song', async () => {
      const reply = await handlers.move.execute(
        context({ integers: { to: 1 }, strings: { from: '3' } }),
      );

      expect(viewText(reply)).toBe(
        'Moved [Track ddddddddddd](https://www.youtube.com/watch?v=ddddddddddd) to position 1',
      );
      expect(upcomingIds(playback)).toEqual(['ddddddddddd', 'bbbbbbbbbbb', 'ccccccccccc']);
    });

    it('edits the song a member names', async () => {
      const reply = await handlers.remove.execute(context({ strings: { position: 'track CCC' } }));

      expect(viewText(reply)).toContain('Removed [Track ccccccccccc]');
      expect(upcomingIds(playback)).toEqual(['bbbbbbbbbbb', 'ddddddddddd']);
    });

    it('edits the suggested song wherever the queue has moved it', async () => {
      const choices = await handlers.remove.autocomplete?.({
        guildId: GUILD_ID,
        option: { name: 'position', value: 'ccc' },
        userId: '42',
      });
      const [{ value } = { value: '' }] = choices ?? [];
      playback.move(GUILD_ID, 'voice-1', 2, 1);

      await handlers.remove.execute(context({ strings: { position: value } }));

      expect(upcomingIds(playback)).toEqual(['bbbbbbbbbbb', 'ddddddddddd']);
      expect(() => handlers.remove.execute(context({ strings: { position: value } }))).toThrow(
        RequestNotFoundError,
      );
      expect(upcomingIds(playback)).toEqual(['bbbbbbbbbbb', 'ddddddddddd']);
    });

    it('asks which song an unclear name means, changing nothing', async () => {
      for (const name of ['track', 'polka']) {
        expect(await handlers.skipto.execute(context({ strings: { position: name } }))).toEqual({
          content: 'Pick a song from the list, or use its position in the queue',
          ephemeral: true,
        });
      }
      expect(upcomingIds(playback)).toHaveLength(3);
    });

    it('says the queue is empty when there is no song to name', async () => {
      playback.clear(GUILD_ID, 'voice-1');

      expect(await handlers.remove.execute(context({ strings: { position: 'ccc' } }))).toEqual({
        content: 'The queue is empty',
        ephemeral: true,
      });
    });

    it('skips to a song', async () => {
      const reply = await handlers.skipto.execute(context({ strings: { position: '2' } }));
      await flush();

      expect(viewText(reply)).toBe(
        'Skipped to [Track ccccccccccc](https://www.youtube.com/watch?v=ccccccccccc) ⏭️',
      );
      expect(registry.get(GUILD_ID)?.state).toMatchObject({ current: { id: 'ccccccccccc' } });
    });

    it('shuffles the queue', async () => {
      expect(await handlers.shuffle.execute(context())).toEqual({ content: 'Queue shuffled 🔀' });
      expect(upcomingIds(playback).toSorted((a, b) => a.localeCompare(b))).toEqual([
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
      ['on', true, 'Autoplay enabled. Songs like the last one will play once the queue ends 📻'],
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
      expect(upcomingIds(playback)).toEqual([]);

      const empty = { content: 'The queue is empty', ephemeral: true };
      expect(await handlers.clear.execute(context())).toEqual(empty);
      expect(await handlers.shuffle.execute(context())).toEqual({
        content: 'Add at least two songs to the queue to shuffle it',
        ephemeral: true,
      });
    });

    it.each(['remove', 'move', 'skipto'] as const)(
      'rejects %s without its positions',
      async (name) => {
        const reply = await handlers[name].execute(context());

        expect(reply).toEqual({ content: 'Missing position option', ephemeral: true });
        expect(upcomingIds(playback)).toHaveLength(3);
      },
    );

    it.each([
      ['remove', { strings: { position: '1' } }],
      ['move', { integers: { to: 2 }, strings: { from: '1' } }],
      ['skipto', { strings: { position: '1' } }],
      ['shuffle', {}],
      ['clear', {}],
    ] as const)("refuses %s from members outside the bot's voice channel", (name, options) => {
      expect(() =>
        handlers[name].execute(context({ ...options, voiceChannelId: 'voice-other' })),
      ).toThrow(NotListeningError);
      expect(upcomingIds(playback)).toEqual(['bbbbbbbbbbb', 'ccccccccccc', 'ddddddddddd']);
    });

    it('propagates positions outside the queue to the interaction handler', () => {
      expect(() => handlers.remove.execute(context({ strings: { position: '4' } }))).toThrow(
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
        await playAndReply(handlers);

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
      await playAndReply(handlers);

      expect(await handlers[name].execute(context())).toEqual({
        content: 'The song is already playing',
        ephemeral: true,
      });
    },
  );

  it('says privately that the song is already paused', async () => {
    await playAndReply(handlers);
    await handlers.pause.execute(context());

    expect(await handlers.pause.execute(context())).toEqual({
      content: 'The song is already paused. Use /resume to continue',
      ephemeral: true,
    });
    expect(await handlers.resume.execute(context())).toEqual({ content: 'Playback resumed ▶️' });
  });

  it('refuses to go back before a song ended', async () => {
    await playAndReply(handlers);

    expect(() => handlers.previous.execute(context())).toThrow(NoPreviousTrackError);
    expect(registry.get(GUILD_ID)?.state).toMatchObject({ current: { id: 'aaaaaaaaaaa' } });
  });

  describe('seek', () => {
    beforeEach(() => {
      resolver.chapters = CHAPTERS;
    });

    it('jumps to a time in the current song', async () => {
      await playAndReply(handlers);

      expect(await seekTo('1:23')).toEqual({ content: 'Jumped to 1:23 ⏩' });
      await flush();

      expect(startsOf()).toEqual([0, 83_000]);
    });

    it('jumps to the first chapter whose title contains the text', async () => {
      await playAndReply(handlers);

      expect(await seekTo('harbor')).toEqual({ content: 'Jumped to 0:40 ⏩' });
      await flush();

      expect(startsOf()).toEqual([0, 40_000]);
    });

    it('explains how to write a position it cannot read', async () => {
      await playAndReply(handlers);

      const reply = await seekTo('chorus');

      expect(reply).toEqual({
        content: 'Use a time like 1:23 or 83, or pick one of the chapters',
        ephemeral: true,
      });
      expect(startsOf()).toEqual([0]);
    });

    it('refuses a time past the end of the song', async () => {
      await playAndReply(handlers);

      expect(() => seekTo('3:33')).toThrow(SeekPositionError);
    });

    it('reports an idle player', async () => {
      expect(await seekTo('1:00')).toEqual({
        content: 'Nothing is playing right now. Use /play to start a song',
        ephemeral: true,
      });
    });

    it("refuses members outside the bot's voice channel", async () => {
      await playAndReply(handlers);

      expect(() => seekTo('1:00', { voiceChannelId: 'voice-other' })).toThrow(NotListeningError);
      expect(startsOf()).toEqual([0]);
    });

    it('offers the chapters of the current song', async () => {
      expect(await positionChoices('')).toEqual([]);

      await playAndReply(handlers);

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
    await playAndReply(handlers);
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

    expect(viewText(reply)).toContain('**Heartbeat latency** · 37ms');
    expect(viewText(reply)).toContain('**Playing in** · 2 servers');
  });

  it("reports the song status of the member's voice channel", async () => {
    const checked: string[] = [];
    const withStatus = createCommandHandlers({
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
    expect(viewText(reply)).toContain('**Song in the channel status** · Shown in <#voice-1>');
  });

  it('groups the commands by what they are for', async () => {
    const reply = await handlers.help.execute(context());

    const [intro, ...sections] = viewText(reply).split(/\n(?=\*\*)/);

    expect(intro).toBe(
      '### 🪐 Saturn\nStart with `/play` and a song name or a YouTube link, or pick **Apps → Play in Saturn** ' +
        'on a message with a YouTube link. Only members in my voice channel can control ' +
        "playback, with these commands or the player card's buttons.",
    );
    expect(sections).toEqual([
      [
        '**Start music**',
        '`/play` · Play a YouTube video or playlist, or queue it',
        '`/playnext` · Queue a YouTube video or playlist ahead of the others',
      ].join('\n'),
      [
        '**Control playback**',
        '`/pause` · Pause the currently playing song',
        '`/resume` or `/unpause` · Resume the paused song',
        '`/skip` · Skip the currently playing song',
        '`/previous` · Play the previous song again',
        '`/skipto` · Skip to a song in the queue',
        '`/seek` · Jump to a time or chapter of the current song',
        '`/stop` · Stop playback and clear the queue',
      ].join('\n'),
      [
        '**Queue**',
        '`/nowplaying` · Show the currently playing song and its progress',
        '`/queue` · Show the songs in the queue',
        '`/remove` · Remove a song from the queue',
        '`/move` · Move a song to another queue position',
        '`/shuffle` · Shuffle the queue',
        '`/loop` · Repeat the current song or the whole queue',
        '`/autoplay` · Keep playing songs like the last one once the queue ends',
        '`/clear` · Remove every song from the queue, keeping the current one',
      ].join('\n'),
      [
        '**Saturn**',
        '`/help` · Show what Saturn can do and how to start',
        '`/ping` · Check that Saturn responds',
        '`/health` · Show how Saturn is running',
      ].join('\n'),
    ]);
  });
});
