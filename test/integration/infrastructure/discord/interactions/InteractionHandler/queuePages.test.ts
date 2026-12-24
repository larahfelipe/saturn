import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { PlayerRegistry } from '../../../../../../src/application/music/PlayerRegistry.ts';
import { InteractionHandler } from '../../../../../../src/infrastructure/discord/interactions/InteractionHandler.ts';
import type { PlayerCardPresenter } from '../../../../../../src/infrastructure/discord/presenters/PlayerCardPresenter.ts';
import type { CardPayload } from '../../../../../../src/infrastructure/discord/views/components.ts';
import { noticeCard } from '../../../../../../src/infrastructure/discord/views/noticeCard.ts';
import { buttons } from '../../../../../fixtures/cards.ts';
import type { RecordingLogger } from '../../../../../fixtures/fakes.ts';
import { flushTimers, trackUrl } from '../../../../../fixtures/fakes.ts';
import {
  COMPONENTS_V2,
  EPHEMERAL,
  handlerWorld,
  optionsOf,
  STALE_CONTROL,
} from '../../../../../fixtures/handlerWorld.ts';
import {
  FakeButtonInteraction,
  FakeCommandInteraction,
  FakeOtherInteraction,
  GUILD_ID,
  OTHER_GUILD_ID,
  USER_ID,
  VOICE_CHANNEL_ID,
} from '../../../../../fixtures/interactions.ts';
import type { ResponseCall } from '../../../../../fixtures/interactions.ts';

function pageButton(from: ResponseCall | undefined, label: string): FakeButtonInteraction {
  const payload = (from !== undefined && 'options' in from ? from.options : {}) as CardPayload;
  const button = buttons(payload).find((item) => 'label' in item && item.label === label);
  if (button === undefined || !('custom_id' in button)) throw new Error(`no ${label} button`);
  return new FakeButtonInteraction(button.custom_id, { voiceChannelId: null });
}

describe(InteractionHandler, () => {
  let registry: PlayerRegistry;
  let logger: RecordingLogger;
  let handler: InteractionHandler;
  let cards: PlayerCardPresenter;

  beforeEach(() => {
    ({ cards, handler, logger, registry } = handlerWorld());
  });

  afterEach(() => {
    cards.dispose();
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
          options: expect.objectContaining({ flags: COMPONENTS_V2 }) as unknown,
        },
      ]);
      expect(optionsOf(next.responses[0])).toContain('Page 2/2 · 11 songs · 39:03 total');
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

      expect(shrunk.responses.map(({ method }) => method)).toEqual(['update']);
      expect(optionsOf(shrunk.responses[0])).toContain('Page 1/1 · 0 songs · 0:00 total');
      expect(ended.responses).toEqual([
        { method: 'update', options: noticeCard('The queue is empty') },
      ]);
    });

    it('answers a queue an older version sent as an embed privately', async () => {
      const press = new FakeButtonInteraction(`queue:2:${GUILD_ID}`, { card: false });

      await handler.handle(press.asInteraction());

      expect(press.responses.map(({ method }) => method)).toEqual(['reply']);
      expect(press.ephemeral).toBe(true);
      expect(optionsOf(press.responses[0])).toContain('Page 2/2');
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
