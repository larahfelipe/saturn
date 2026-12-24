import { ComponentType } from 'discord.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { TrackUnavailableError } from '../../../../../../src/application/errors.ts';
import type { PlaybackService } from '../../../../../../src/application/music/PlaybackService.ts';
import type { PlayerRegistry } from '../../../../../../src/application/music/PlayerRegistry.ts';
import { InteractionHandler } from '../../../../../../src/infrastructure/discord/interactions/InteractionHandler.ts';
import type { PlayerCardPresenter } from '../../../../../../src/infrastructure/discord/presenters/PlayerCardPresenter.ts';
import { noticeCard } from '../../../../../../src/infrastructure/discord/views/noticeCard.ts';
import { upcomingIds } from '../../../../../fixtures/commands.ts';
import type { FakeResolver, RecordingLogger } from '../../../../../fixtures/fakes.ts';
import { flush, flushTimers, trackUrl } from '../../../../../fixtures/fakes.ts';
import {
  ALTERNATIVES,
  componentOf,
  COMPONENTS_V2,
  EPHEMERAL,
  handlerWorld,
  optionsOf,
  OTHER_USER_ID,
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

describe(InteractionHandler, () => {
  let resolver: FakeResolver;
  let registry: PlayerRegistry;
  let logger: RecordingLogger;
  let handler: InteractionHandler;
  let cards: PlayerCardPresenter;
  let playback: PlaybackService;

  beforeEach(() => {
    ({ cards, handler, logger, playback, registry, resolver } = handlerWorld());
  });

  afterEach(() => {
    cards.dispose();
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
          options: noticeCard(
            `<@${USER_ID}> removed [Track unknown](${trackUrl('unknown')}) from the queue`,
          ),
        },
      ]);
      expect(upcomingIds(playback)).toEqual([]);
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
          options: expect.objectContaining({ flags: COMPONENTS_V2 }) as unknown,
        },
      ]);
      const swapped = optionsOf(interaction.responses[1]);
      expect(swapped).toContain('Added to the queue · position 1');
      expect(swapped).toContain('[Track zzzzzzzzzzz]');
      expect(swapped).toContain(String.raw`Starts in about 4 minutes\n-# Added by <@${USER_ID}>`);
      const offered = componentOf(interaction.responses[1], ComponentType.StringSelect).options;
      expect(offered?.map(({ value }) => value)).toEqual([
        trackUrl('unknown'),
        trackUrl('yyyyyyyyyyy'),
      ]);
      expect(componentOf(interaction.responses[1], ComponentType.Button).custom_id).toBe(
        componentOf(queued.responses[1], ComponentType.Button).custom_id,
      );
      expect(upcomingIds(playback)).toEqual(['zzzzzzzzzzz']);
      expect(resolver.calls.at(-1)?.request).toEqual({
        query: trackUrl('zzzzzzzzzzz'),
        requestedBy: USER_ID,
      });
    });

    it('shows the song that plays when the swapped song had started', async () => {
      const interaction = pick(queued.responses[1], trackUrl('zzzzzzzzzzz'));
      registry.get(GUILD_ID)?.skip();
      await flushTimers();

      await handler.handle(interaction.asInteraction());
      await flushTimers();

      expect(registry.get(GUILD_ID)?.nowPlaying?.track.id).toBe('zzzzzzzzzzz');
      const swapped = optionsOf(interaction.responses[1]);
      expect(swapped).toContain('▶️ Now playing');
      expect(swapped).toContain('[Track zzzzzzzzzzz]');
      expect(swapped).toContain(`-# Requested by <@${USER_ID}>`);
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
      expect(upcomingIds(playback)).toEqual(['unknown']);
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
      expect(upcomingIds(playback)).toEqual(['unknown']);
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
      expect(upcomingIds(playback)).toEqual([]);
    });
  });
});
