import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { PlaybackService } from '../../../../../src/application/music/PlaybackService.ts';
import { PlayerRegistry } from '../../../../../src/application/music/PlayerRegistry.ts';
import { COMMAND_DEFINITIONS } from '../../../../../src/infrastructure/discord/commands/commandDefinitions.ts';
import { createCommandHandlers } from '../../../../../src/infrastructure/discord/commands/createCommandHandlers.ts';
import { runControl } from '../../../../../src/infrastructure/discord/controls/runControl.ts';
import { PlayerCardPresenter } from '../../../../../src/infrastructure/discord/presenters/PlayerCardPresenter.ts';
import { BOT, COMPLETIONS, context } from '../../../../fixtures/commands.ts';
import {
  FakeResolver,
  FakeVoiceConnector,
  flushTimers,
  RecordingLogger,
  trackUrl,
} from '../../../../fixtures/fakes.ts';
import {
  FakeCardChannel,
  FakeCardMessage,
  GUILD_ID,
  HEALTH,
} from '../../../../fixtures/interactions.ts';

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
