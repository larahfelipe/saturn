import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MAX_QUEUE_LENGTH } from '../../../../../src/application/music/GuildPlayer.ts';
import type { NowPlaying } from '../../../../../src/application/music/GuildPlayer.ts';
import type { Track, TrackChapter } from '../../../../../src/domain/music/Track.ts';
import {
  CARD_UPDATE_DELAY_MS,
  PlayerCardPresenter,
} from '../../../../../src/infrastructure/discord/presenters/PlayerCardPresenter.ts';
import type {
  CardClaim,
  PlaybackView,
} from '../../../../../src/infrastructure/discord/presenters/PlayerCardPresenter.ts';
import type { CardPayload } from '../../../../../src/infrastructure/discord/views/components.ts';
import { RecordingLogger } from '../../../../fixtures/fakes.ts';
import { FakeCardChannel, FakeCardMessage } from '../../../../fixtures/interactions.ts';
import { makeTrack } from '../../../../fixtures/tracks.ts';

const GUILD = '123456789012345678';
const TEXT_CHANNEL = '323456789012345678';
const USER = '300000000000000003';
const CHAPTERS = [
  { startMs: 0, title: 'Intro' },
  { startMs: 60_000, title: 'Harbor Lights' },
  { startMs: 120_000, title: 'Outro' },
];

class FakePlayback implements PlaybackView {
  current: NowPlaying | undefined;
  queue: Track[] = [];

  nowPlaying(): NowPlaying | undefined {
    return this.current;
  }

  upcoming(): readonly Track[] {
    return this.queue;
  }
}

function claimed(claim: CardClaim | undefined): CardClaim {
  if (claim === undefined) throw new Error('nothing claimed');
  return claim;
}

function contents(payload: CardPayload | undefined): string {
  return JSON.stringify(payload);
}

function isPlaying({ playing }: { readonly playing: boolean }): boolean {
  return playing;
}

async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(CARD_UPDATE_DELAY_MS);
}

describe(PlayerCardPresenter, () => {
  let channel: FakeCardChannel;
  let channels: Map<string, FakeCardChannel>;
  let logger: RecordingLogger;
  let playback: FakePlayback;
  let presenter: PlayerCardPresenter;
  let now: number;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    now = Date.UTC(2026, 11, 11, 21);
    channel = new FakeCardChannel();
    channels = new Map([[TEXT_CHANNEL, channel]]);
    logger = new RecordingLogger();
    playback = new FakePlayback();
    presenter = new PlayerCardPresenter({
      channels: (id) => channels.get(id),
      logger,
      now: () => now,
      playback,
    });
  });

  afterEach(() => {
    presenter.dispose();
    vi.useRealTimers();
  });

  function pause(): void {
    const current = playback.current;
    if (current === undefined) throw new Error('nothing playing');
    playback.current = { ...current, paused: true };
  }

  function start(id: string, requestedBy = USER, chapters: readonly TrackChapter[] = []): Track {
    const track = makeTrack({ chapters, id, requestedBy, title: `Song ${id}` });
    playback.current = {
      autoplay: false,
      autoplayed: false,
      channelId: 'voice-1',
      elapsedMs: 0,
      hasPrevious: false,
      loop: 'off',
      paused: false,
      track,
    };
    presenter.trackStarted(GUILD, track);
    return track;
  }

  async function startPosted(chapters: readonly TrackChapter[] = []): Promise<FakeCardMessage> {
    presenter.useChannel(GUILD, TEXT_CHANNEL);
    start('aaaaaaaaaaa', USER, chapters);
    await settle();
    const message = channel.messages.at(-1);
    if (message === undefined) throw new Error('no card posted');
    return message;
  }

  async function endPosted(): Promise<FakeCardMessage> {
    const message = await startPosted();
    presenter.playbackEnded(GUILD, 'finished');
    await vi.advanceTimersByTimeAsync(0);
    return message;
  }

  function playTo(elapsedMs: number, paused = false): void {
    const current = playback.current;
    if (current === undefined) throw new Error('nothing playing');
    playback.current = { ...current, elapsedMs, paused };
  }

  it('posts the card a moment after a track starts, in the channel last used', async () => {
    presenter.useChannel(GUILD, TEXT_CHANNEL);
    start('aaaaaaaaaaa');

    await vi.advanceTimersByTimeAsync(CARD_UPDATE_DELAY_MS - 1);
    expect(channel.messages).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);

    expect(channel.messages).toHaveLength(1);
    expect(contents(channel.messages[0]?.payload)).toContain('Song aaaaaaaaaaa');
    expect(presenter.isLive(GUILD, 'message-1')).toBe(true);
  });

  it('turns a burst of changes into one edit and skips edits that change nothing', async () => {
    const card = await startPosted();

    playback.queue = [makeTrack({ id: 'bbbbbbbbbbb' })];
    presenter.playbackChanged(GUILD);
    playback.queue = [makeTrack({ id: 'bbbbbbbbbbb' }), makeTrack({ id: 'ccccccccccc' })];
    presenter.playbackChanged(GUILD);
    await settle();
    presenter.playbackChanged(GUILD);
    await settle();

    expect(card.edits).toHaveLength(1);
    expect(contents(card.edits[0])).toContain('1 more song');
  });

  it('replaces the card when the next track starts', async () => {
    const first = await startPosted();

    start('bbbbbbbbbbb');
    await settle();

    expect(channel.messages).toHaveLength(2);
    expect(contents(channel.messages[1]?.payload)).toContain('Song bbbbbbbbbbb');
    expect(first.deleted).toBe(true);
  });

  it('keeps one request in flight and applies later changes after it', async () => {
    channel.manual = true;
    presenter.useChannel(GUILD, TEXT_CHANNEL);
    start('aaaaaaaaaaa');
    await settle();

    pause();
    presenter.playbackChanged(GUILD);
    await settle();
    expect(channel.messages).toHaveLength(1);

    channel.release();
    await vi.advanceTimersByTimeAsync(0);

    expect(channel.messages).toHaveLength(1);
    expect(contents(channel.messages[0]?.edits[0])).toContain('Paused at');
  });

  describe('replies', () => {
    it('lets the reply to play become the card of the track it started', async () => {
      start('aaaaaaaaaaa');
      presenter.useChannel(GUILD, TEXT_CHANNEL);

      const claim = presenter.claim(GUILD);
      expect(contents(claim?.payload)).toContain('Song aaaaaaaaaaa');
      const reply = new FakeCardMessage('reply-1', claimed(claim).payload);
      claim?.settle(reply);
      await settle();
      expect(channel.messages).toHaveLength(0);

      pause();
      presenter.playbackChanged(GUILD);
      await settle();
      expect(reply.edits).toHaveLength(1);
      expect(presenter.isLive(GUILD, 'reply-1')).toBe(true);
    });

    it('posts the card itself when the reply could not be sent', async () => {
      start('aaaaaaaaaaa');
      presenter.useChannel(GUILD, TEXT_CHANNEL);

      presenter.claim(GUILD)?.settle(undefined);
      await settle();

      expect(channel.messages).toHaveLength(1);
    });

    it('claims only a card that is not posted yet, unless asked to replace it', async () => {
      const card = await startPosted();

      expect(presenter.claim(GUILD)).toBeUndefined();
      const claim = presenter.claim(GUILD, { progress: true, replace: true });
      expect(contents(claim?.payload)).toContain('●');
      claim?.settle(new FakeCardMessage('reply-1', claim.payload));

      expect(card.deleted).toBe(true);
      expect(presenter.isLive(GUILD, 'reply-1')).toBe(true);
    });

    it('waits for a pending reply before posting the next card', async () => {
      start('aaaaaaaaaaa');
      presenter.useChannel(GUILD, TEXT_CHANNEL);
      const claim = presenter.claim(GUILD);

      start('bbbbbbbbbbb');
      await settle();
      expect(channel.messages).toHaveLength(0);

      const reply = new FakeCardMessage('reply-1', claimed(claim).payload);
      claim?.settle(reply);
      await settle();
      expect(channel.messages).toHaveLength(1);
      expect(reply.deleted).toBe(true);
    });
  });

  describe('buttons', () => {
    it('renders the card for a press on it and drops the pending edit', async () => {
      const card = await startPosted();

      pause();
      presenter.playbackChanged(GUILD);
      const payload = presenter.respond(GUILD, card.id);
      await settle();

      expect(contents(payload)).toContain('Paused at');
      expect(card.edits).toHaveLength(0);
    });

    it('leaves other messages and a card with a request in flight to the presenter', async () => {
      channel.manual = true;
      presenter.useChannel(GUILD, TEXT_CHANNEL);
      start('aaaaaaaaaaa');
      await settle();

      expect(presenter.respond(GUILD, 'message-1')).toBeUndefined();
      channel.release();
      await vi.advanceTimersByTimeAsync(0);
      expect(presenter.respond(GUILD, 'message-9')).toBeUndefined();
      expect(presenter.respond(GUILD, 'message-1')).toBeDefined();
    });

    it('edits the card again after a button update failed', async () => {
      const card = await startPosted();
      presenter.respond(GUILD, card.id);

      presenter.refresh(GUILD);
      await settle();

      expect(card.edits).toHaveLength(1);
    });
  });

  describe('notes', () => {
    it('shows who paused until the next track starts', async () => {
      const card = await startPosted();

      expect(presenter.attribute(GUILD, { kind: 'pause', userId: USER }, () => true)).toBe(true);
      await settle();
      expect(contents(card.edits[0])).toContain(`paused by <@${USER}>`);

      start('bbbbbbbbbbb');
      await settle();
      expect(contents(channel.messages[1]?.payload)).not.toContain('paused by');
    });

    it('carries a skip over to the card of the next track only', async () => {
      presenter.useChannel(GUILD, TEXT_CHANNEL);
      const skipped = start('aaaaaaaaaaa');
      await settle();

      presenter.attribute(GUILD, { kind: 'skip', track: skipped, userId: USER }, () => true);
      start('bbbbbbbbbbb');
      await settle();
      start('ccccccccccc');
      await settle();

      expect(contents(channel.messages[1]?.payload)).toContain('skipped “Song aaaaaaaaaaa”');
      expect(contents(channel.messages[2]?.payload)).not.toContain('skipped');
    });

    it('says on the next card which song could not be played, and why', async () => {
      presenter.useChannel(GUILD, TEXT_CHANNEL);
      const failed = start('aaaaaaaaaaa');
      presenter.trackFailed(GUILD, failed, 'region-blocked');
      start('bbbbbbbbbbb');
      await settle();
      start('ccccccccccc');
      await settle();

      expect(channel.messages).toHaveLength(2);
      expect(contents(channel.messages[0]?.payload)).toContain(
        '⚠️ Skipped “Song aaaaaaaaaaa”: it is blocked where I am',
      );
      expect(contents(channel.messages[1]?.payload)).not.toContain('Skipped');
    });

    it('counts songs that could not be played in a row', async () => {
      presenter.useChannel(GUILD, TEXT_CHANNEL);
      for (const id of ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc']) {
        presenter.trackFailed(GUILD, start(id), 'not-found');
      }
      start('ddddddddddd');
      await settle();

      expect(contents(channel.messages[0]?.payload)).toContain(
        '⚠️ Skipped 3 songs that could not be played',
      );
    });

    it('says why the last song could not be played when playback ends', async () => {
      presenter.useChannel(GUILD, TEXT_CHANNEL);
      start('aaaaaaaaaaa');
      await settle();
      presenter.trackFailed(GUILD, start('bbbbbbbbbbb'), 'playback');

      presenter.playbackEnded(GUILD, 'finished');
      await vi.advanceTimersByTimeAsync(0);

      const ended = contents(channel.messages[0]?.edits[0]);
      expect(ended).toContain('⚠️ Skipped “Song bbbbbbbbbbb”: its audio stream failed');
      expect(ended).toContain('1 song ·');
    });

    it('ignores a failure in a guild without a card', () => {
      presenter.trackFailed(GUILD, makeTrack({ id: 'aaaaaaaaaaa' }), 'private');

      expect(channel.messages).toEqual([]);
    });

    it('carries going back over to the card of the previous track', async () => {
      presenter.useChannel(GUILD, TEXT_CHANNEL);
      start('bbbbbbbbbbb');
      await settle();

      presenter.attribute(GUILD, { kind: 'previous', userId: USER }, () => true);
      start('aaaaaaaaaaa');
      await settle();

      expect(contents(channel.messages[1]?.payload)).toContain(`<@${USER}> went back a song`);
    });

    it('credits who stopped playback at its end', async () => {
      const card = await startPosted();

      presenter.attribute(GUILD, { kind: 'stop', userId: USER }, () => {
        presenter.playbackEnded(GUILD, 'stopped');
        return true;
      });
      await vi.advanceTimersByTimeAsync(0);

      expect(contents(card.edits[0])).toContain(`Stopped by <@${USER}>.`);
    });

    it('tells from the result of a change whether it happened', async () => {
      const card = await startPosted();
      const note = { kind: 'pause', userId: USER } as const;

      const unchanged = presenter.attribute(GUILD, note, () => ({ playing: false }), isPlaying);
      await settle();
      expect(unchanged).toEqual({ playing: false });
      expect(card.edits).toHaveLength(0);

      presenter.attribute(GUILD, note, () => ({ playing: true }), isPlaying);
      await settle();
      expect(contents(card.edits[0])).toContain(`paused by <@${USER}>`);
    });

    it('credits nobody for a change that did not happen', async () => {
      const card = await startPosted();

      expect(presenter.attribute(GUILD, { kind: 'pause', userId: USER }, () => false)).toBe(false);
      presenter.attribute(GUILD, { kind: 'stop', userId: USER }, () => false);
      await settle();
      presenter.playbackEnded(GUILD, 'stopped');
      await vi.advanceTimersByTimeAsync(0);

      expect(card.edits).toHaveLength(1);
      expect(contents(card.edits[0])).toContain('Playback was stopped.');
    });

    it('credits nobody once a failed change has thrown', async () => {
      const card = await startPosted();
      const failure = new Error('not listening');

      expect(() =>
        presenter.attribute(GUILD, { kind: 'stop', userId: USER }, () => {
          throw failure;
        }),
      ).toThrow(failure);
      presenter.playbackEnded(GUILD, 'stopped');
      await vi.advanceTimersByTimeAsync(0);

      expect(contents(card.edits[0])).toContain('Playback was stopped.');
    });

    it('leaves out earlier notes when playback ends for another reason', async () => {
      const card = await startPosted();
      presenter.attribute(GUILD, { kind: 'pause', userId: USER }, () => true);
      await settle();

      presenter.playbackEnded(GUILD, 'connection-lost');
      await vi.advanceTimersByTimeAsync(0);

      expect(contents(card.edits[1])).not.toContain('paused by');
    });
  });

  describe('chapters', () => {
    it('edits the card only when the next chapter starts', async () => {
      const card = await startPosted(CHAPTERS);
      expect(contents(card.payload)).toContain('Chapter 1 of 3 · Intro');

      await vi.advanceTimersByTimeAsync(60_000 - 1);
      playTo(60_000);
      await vi.advanceTimersByTimeAsync(1);
      expect(card.edits).toHaveLength(0);
      await settle();

      expect(card.edits).toHaveLength(1);
      expect(contents(card.edits[0])).toContain('Chapter 2 of 3 · Harbor Lights');
    });

    it('times the next chapter from where playback is', async () => {
      const card = await startPosted(CHAPTERS);
      playTo(100_000);
      presenter.playbackChanged(GUILD);
      await settle();
      expect(contents(card.edits[0])).toContain('Chapter 2 of 3');

      await vi.advanceTimersByTimeAsync(20_000 - 1);
      expect(card.edits).toHaveLength(1);
      playTo(121_000);
      await vi.advanceTimersByTimeAsync(1);
      await settle();

      expect(contents(card.edits[1])).toContain('Chapter 3 of 3 · Outro');
    });

    it('stops following chapters while paused and after the last one', async () => {
      const card = await startPosted(CHAPTERS);
      playTo(30_000, true);
      presenter.playbackChanged(GUILD);
      await settle();
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(120_000);
      expect(card.edits).toHaveLength(1);

      playTo(130_000);
      presenter.playbackChanged(GUILD);
      await settle();

      expect(contents(card.edits[1])).toContain('Chapter 3 of 3');
      expect(vi.getTimerCount()).toBe(0);
    });

    it('stops following chapters when playback ends', async () => {
      await startPosted(CHAPTERS);
      expect(vi.getTimerCount()).toBe(1);

      presenter.playbackEnded(GUILD, 'stopped');

      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe('end of playback', () => {
    it('turns the card into a summary that offers to play the session again', async () => {
      presenter.useChannel(GUILD, TEXT_CHANNEL);
      start('aaaaaaaaaaa', '100000000000000001');
      await settle();
      start('bbbbbbbbbbb', '100000000000000002');
      await settle();
      now += 600_000;

      presenter.playbackEnded(GUILD, 'channel-empty');
      await vi.advanceTimersByTimeAsync(0);

      const ended = contents(channel.messages[1]?.edits[0]);
      expect(ended).toContain('Everyone left <#voice-1>, so I left too.');
      expect(ended).toContain('2 songs · 10 minutes · from 2 people');
      expect(ended).toContain(`player:replay:${GUILD}`);
      expect(ended).toContain(`player:radio:${GUILD}`);
      expect(ended).not.toContain(`player:pause:${GUILD}`);
      presenter.playbackChanged(GUILD);
      await settle();
      expect(channel.messages[1]?.edits).toHaveLength(1);
    });

    it('posts nothing for playback that ended before its card', async () => {
      presenter.useChannel(GUILD, TEXT_CHANNEL);
      start('aaaaaaaaaaa');

      presenter.playbackEnded(GUILD, 'finished');
      await settle();

      expect(channel.messages).toHaveLength(0);
    });

    it('ends a reply that was still being sent', async () => {
      start('aaaaaaaaaaa');
      const claim = presenter.claim(GUILD);
      presenter.playbackEnded(GUILD, 'finished');

      const reply = new FakeCardMessage('reply-1', claimed(claim).payload);
      claim?.settle(reply);
      await vi.advanceTimersByTimeAsync(0);

      expect(contents(reply.edits[0])).toContain('The queue finished.');
    });

    it('starts a fresh card for the next session', async () => {
      await startPosted();
      presenter.playbackEnded(GUILD, 'finished');

      presenter.useChannel(GUILD, TEXT_CHANNEL);
      start('bbbbbbbbbbb');
      await settle();

      expect(channel.messages).toHaveLength(2);
      expect(channel.messages[0]?.deleted).toBe(false);
    });
  });

  describe('ended sessions', () => {
    it('remembers each song that played once, in order, and the last one', async () => {
      presenter.useChannel(GUILD, TEXT_CHANNEL);
      const first = start('aaaaaaaaaaa');
      const second = start('bbbbbbbbbbb');
      const again = start('aaaaaaaaaaa');
      const failed = start('ccccccccccc');
      presenter.trackFailed(GUILD, failed, 'lookup');
      await settle();
      const message = channel.messages.at(-1);

      presenter.playbackEnded(GUILD, 'finished');

      expect(presenter.endedSession(GUILD, message?.id ?? '')).toEqual({
        last: again,
        played: [first, second],
      });
    });

    it('remembers at most a full queue of songs', async () => {
      presenter.useChannel(GUILD, TEXT_CHANNEL);
      const tracks = Array.from({ length: MAX_QUEUE_LENGTH + 1 }, (_, index) =>
        start(`song${String(index).padStart(7, '0')}`),
      );
      await settle();
      const message = channel.messages.at(-1);

      presenter.playbackEnded(GUILD, 'finished');

      const session = presenter.endedSession(GUILD, message?.id ?? '');
      expect(session?.played).toEqual(tracks.slice(0, MAX_QUEUE_LENGTH));
      expect(session?.last).toBe(tracks.at(-1));
    });

    it('offers nothing for a session whose songs all failed', async () => {
      const message = await startPosted();
      presenter.trackFailed(GUILD, makeTrack({ id: 'aaaaaaaaaaa' }), 'playback');

      presenter.playbackEnded(GUILD, 'finished');
      await vi.advanceTimersByTimeAsync(0);

      expect(contents(message.edits[0])).not.toContain('custom_id');
      expect(presenter.endedSession(GUILD, message.id)).toBeUndefined();
    });

    it('answers only for the ended card itself', async () => {
      const message = await endPosted();

      expect(presenter.endedSession(GUILD, message.id)).toBeDefined();
      expect(presenter.endedSession(GUILD, 'another-message')).toBeUndefined();
      expect(presenter.endedSession('999999999999999999', message.id)).toBeUndefined();
    });

    it('takes the offers off the ended card once a new session starts', async () => {
      const message = await endPosted();

      start('bbbbbbbbbbb');
      await vi.advanceTimersByTimeAsync(0);

      expect(message.edits).toHaveLength(2);
      expect(contents(message.edits[1])).toContain('The queue finished.');
      expect(contents(message.edits[1])).not.toContain('custom_id');
      expect(presenter.endedSession(GUILD, message.id)).toBeUndefined();
    });

    it('takes the offers off an ended card that was still being edited', async () => {
      const message = await startPosted();
      presenter.playbackEnded(GUILD, 'finished');

      start('bbbbbbbbbbb');
      await vi.advanceTimersByTimeAsync(0);

      expect(contents(message.edits[0])).toContain('custom_id');
      expect(contents(message.edits.at(-1))).not.toContain('custom_id');
    });

    it('offers nothing once the ended card cannot be edited', async () => {
      const message = await startPosted();
      message.failEdits = true;

      presenter.playbackEnded(GUILD, 'finished');
      await vi.advanceTimersByTimeAsync(0);

      expect(presenter.endedSession(GUILD, message.id)).toBeUndefined();
    });

    it('forgets the ended sessions once disposed', async () => {
      const message = await endPosted();

      presenter.dispose();

      expect(presenter.endedSession(GUILD, message.id)).toBeUndefined();
    });
  });

  describe('failures', () => {
    it('warns once and carries on without a card when posting fails', async () => {
      channel.failSends = true;
      presenter.useChannel(GUILD, TEXT_CHANNEL);
      start('aaaaaaaaaaa');
      await settle();
      start('bbbbbbbbbbb');
      await settle();

      expect(logger.at('warn')).toMatchObject([{ message: 'player card unavailable' }]);
    });

    it('tries again in the channel of a later play', async () => {
      channel.failSends = true;
      presenter.useChannel(GUILD, TEXT_CHANNEL);
      start('aaaaaaaaaaa');
      await settle();
      const other = new FakeCardChannel();
      channels.set('423456789012345678', other);

      presenter.useChannel(GUILD, '423456789012345678');
      await settle();

      expect(other.messages).toHaveLength(1);
    });

    it('stops editing a card it can no longer edit', async () => {
      const card = await startPosted();
      card.failEdits = true;

      presenter.attribute(GUILD, { kind: 'pause', userId: USER }, () => true);
      await settle();
      start('bbbbbbbbbbb');
      await settle();

      expect(channel.messages).toHaveLength(1);
      expect(logger.at('warn')).toHaveLength(1);
    });

    it('posts no card without a channel to post in', async () => {
      start('aaaaaaaaaaa');
      await settle();

      expect(logger.at('warn')).toMatchObject([{ message: 'player card unavailable' }]);
    });
  });

  it('forgets every card once disposed', async () => {
    presenter.useChannel(GUILD, TEXT_CHANNEL);
    start('aaaaaaaaaaa');

    presenter.dispose();
    await settle();

    expect(vi.getTimerCount()).toBe(0);
    expect(channel.messages).toHaveLength(0);
  });
});
