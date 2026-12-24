import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { PlayerRegistry } from '../../../../../../src/application/music/PlayerRegistry.ts';
import { InteractionHandler } from '../../../../../../src/infrastructure/discord/interactions/InteractionHandler.ts';
import type { PlayerCardPresenter } from '../../../../../../src/infrastructure/discord/presenters/PlayerCardPresenter.ts';
import type { RecordingLogger } from '../../../../../fixtures/fakes.ts';
import { flushTimers } from '../../../../../fixtures/fakes.ts';
import {
  COMPONENTS_V2,
  EPHEMERAL,
  handlerWorld,
  optionsOf,
  playInteraction,
} from '../../../../../fixtures/handlerWorld.ts';
import { FakeButtonInteraction, GUILD_ID, USER_ID } from '../../../../../fixtures/interactions.ts';
import type {
  ButtonInteractionOptions,
  FakeCardChannel,
  FakeCardMessage,
} from '../../../../../fixtures/interactions.ts';

describe(InteractionHandler, () => {
  let registry: PlayerRegistry;
  let logger: RecordingLogger;
  let recorded: string[];
  let handler: InteractionHandler;
  let channel: FakeCardChannel;
  let cards: PlayerCardPresenter;

  beforeEach(() => {
    ({ cards, channel, handler, logger, recorded, registry } = handlerWorld());
  });

  afterEach(() => {
    cards.dispose();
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
        {
          method: 'reply',
          options: {
            content: 'Add at least two songs to the queue to shuffle it',
            flags: EPHEMERAL,
          },
        },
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
});
