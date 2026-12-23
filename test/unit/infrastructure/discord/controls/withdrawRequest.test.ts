import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { NotRequesterError } from '../../../../../src/application/errors.ts';
import { PlaybackService } from '../../../../../src/application/music/PlaybackService.ts';
import { PlayerRegistry } from '../../../../../src/application/music/PlayerRegistry.ts';
import { withdrawRequest } from '../../../../../src/infrastructure/discord/controls/withdrawRequest.ts';
import { PlayerCardPresenter } from '../../../../../src/infrastructure/discord/presenters/PlayerCardPresenter.ts';
import {
  FakeResolver,
  FakeVoiceConnector,
  flushTimers,
  RecordingLogger,
  trackUrl,
} from '../../../../fixtures/fakes.ts';
import { FakeCardChannel, FakeCardMessage, GUILD_ID } from '../../../../fixtures/interactions.ts';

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
