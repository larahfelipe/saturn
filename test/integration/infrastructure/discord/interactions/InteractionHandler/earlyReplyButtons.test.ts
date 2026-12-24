import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PlayerRegistry } from '../../../../../../src/application/music/PlayerRegistry.ts';
import { InteractionHandler } from '../../../../../../src/infrastructure/discord/interactions/InteractionHandler.ts';
import type { PlayerCardPresenter } from '../../../../../../src/infrastructure/discord/presenters/PlayerCardPresenter.ts';
import type { RecordingLogger } from '../../../../../fixtures/fakes.ts';
import { flush } from '../../../../../fixtures/fakes.ts';
import {
  EPHEMERAL,
  handlerWorld,
  playInteraction,
  STALE_CONTROL,
} from '../../../../../fixtures/handlerWorld.ts';
import {
  FakeButtonInteraction,
  GUILD_ID,
  OTHER_GUILD_ID,
} from '../../../../../fixtures/interactions.ts';

describe(InteractionHandler, () => {
  let registry: PlayerRegistry;
  let logger: RecordingLogger;
  let recorded: string[];
  let handler: InteractionHandler;
  let cards: PlayerCardPresenter;

  beforeEach(() => {
    ({ cards, handler, logger, recorded, registry } = handlerWorld());
  });

  afterEach(() => {
    cards.dispose();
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
});
