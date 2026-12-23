import { ComponentType } from 'discord.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  TrackResolutionError,
  TrackUnavailableError,
} from '../../../../../../src/application/errors.ts';
import { MAX_QUEUE_LENGTH } from '../../../../../../src/application/music/GuildPlayer.ts';
import type { PlaybackService } from '../../../../../../src/application/music/PlaybackService.ts';
import { InteractionHandler } from '../../../../../../src/infrastructure/discord/interactions/InteractionHandler.ts';
import type { PlayerCardPresenter } from '../../../../../../src/infrastructure/discord/presenters/PlayerCardPresenter.ts';
import { upcomingIds } from '../../../../../fixtures/commands.ts';
import type { FakeResolver, RecordingLogger } from '../../../../../fixtures/fakes.ts';
import { flushTimers, trackUrl } from '../../../../../fixtures/fakes.ts';
import {
  componentOf,
  EPHEMERAL,
  handlerWorld,
  optionsOf,
  pick,
  playInteraction,
  STALE_CONTROL,
} from '../../../../../fixtures/handlerWorld.ts';
import {
  FakeButtonInteraction,
  FakeCommandInteraction,
  FakeSelectInteraction,
  GUILD_ID,
  OTHER_GUILD_ID,
  USER_ID,
} from '../../../../../fixtures/interactions.ts';
import type {
  ButtonInteractionOptions,
  FakeCardChannel,
} from '../../../../../fixtures/interactions.ts';

function pressSimilar(init: ButtonInteractionOptions = {}): FakeButtonInteraction {
  return new FakeButtonInteraction(`player:similar:${GUILD_ID}`, init);
}

describe(InteractionHandler, () => {
  let resolver: FakeResolver;
  let logger: RecordingLogger;
  let handler: InteractionHandler;
  let channel: FakeCardChannel;
  let cards: PlayerCardPresenter;
  let playback: PlaybackService;

  beforeEach(() => {
    ({ cards, channel, handler, logger, playback, resolver } = handlerWorld());
  });

  afterEach(() => {
    cards.dispose();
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
      expect(upcomingIds(playback)).toEqual(['bbbbbbbbbbb', 'ccccccccccc', 'ddddddddddd']);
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
      expect(upcomingIds(playback)).toEqual(['bbbbbbbbbbb']);
    });
  });
});
