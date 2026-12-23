import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PlaybackService } from '../../../../../../src/application/music/PlaybackService.ts';
import type { PlayerRegistry } from '../../../../../../src/application/music/PlayerRegistry.ts';
import { InteractionHandler } from '../../../../../../src/infrastructure/discord/interactions/InteractionHandler.ts';
import type { PlayerCardPresenter } from '../../../../../../src/infrastructure/discord/presenters/PlayerCardPresenter.ts';
import { upcomingIds } from '../../../../../fixtures/commands.ts';
import type { FakeResolver, FakeVoiceConnector } from '../../../../../fixtures/fakes.ts';
import { flushTimers, trackUrl } from '../../../../../fixtures/fakes.ts';
import {
  COMPONENTS_V2,
  EPHEMERAL,
  handlerWorld,
  optionsOf,
  OTHER_USER_ID,
  playInteraction,
  STALE_CONTROL,
} from '../../../../../fixtures/handlerWorld.ts';
import {
  FakeButtonInteraction,
  FakeCardMessage,
  GUILD_ID,
  USER_ID,
  VOICE_CHANNEL_ID,
} from '../../../../../fixtures/interactions.ts';
import type {
  ButtonInteractionOptions,
  FakeCardChannel,
} from '../../../../../fixtures/interactions.ts';

describe(InteractionHandler, () => {
  let resolver: FakeResolver;
  let voice: FakeVoiceConnector;
  let registry: PlayerRegistry;
  let recorded: string[];
  let handler: InteractionHandler;
  let channel: FakeCardChannel;
  let cards: PlayerCardPresenter;
  let playback: PlaybackService;

  beforeEach(() => {
    ({ cards, channel, handler, playback, recorded, registry, resolver, voice } = handlerWorld());
  });

  afterEach(() => {
    cards.dispose();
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
      expect(upcomingIds(playback)).toEqual(['bbbbbbbbbbb']);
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
      expect(upcomingIds(playback)).toEqual(['bbbbbbbbbbb']);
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
});
