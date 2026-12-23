import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { NowPlaying } from '../../../../src/application/music/GuildPlayer.ts';
import {
  STATUS_UPDATE_DELAY_MS,
  statusText,
  VoiceStatusPresenter,
} from '../../../../src/infrastructure/discord/VoiceStatusPresenter.ts';
import type { StatusChannel } from '../../../../src/infrastructure/discord/VoiceStatusPresenter.ts';
import { RecordingLogger } from '../../../fixtures/fakes.ts';
import { makeTrack } from '../../../fixtures/tracks.ts';

const GUILD = '123456789012345678';
const OTHER_GUILD = '123456789012345679';
const VOICE_CHANNEL = '223456789012345678';
const OTHER_VOICE_CHANNEL = '223456789012345679';

class FakeStatusChannel implements StatusChannel {
  canShowStatus = true;
  failWith: Error | undefined;
  held = false;
  readonly statuses: (string | null)[] = [];

  readonly #releases: (() => void)[] = [];

  release(): void {
    this.#releases.shift()?.();
  }

  async setStatus(status: string | null): Promise<void> {
    if (this.failWith !== undefined) throw this.failWith;
    this.statuses.push(status);
    if (this.held) {
      await new Promise<void>((resolve) => {
        this.#releases.push(resolve);
      });
    }
  }
}

function playing(overrides: Partial<NowPlaying> = {}): NowPlaying {
  return {
    autoplay: false,
    autoplayed: false,
    channelId: VOICE_CHANNEL,
    elapsedMs: 0,
    hasPrevious: false,
    loop: 'off',
    paused: false,
    track: makeTrack({ id: 'aaaaaaaaaaa' }),
    ...overrides,
  };
}

async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(STATUS_UPDATE_DELAY_MS);
}

describe(VoiceStatusPresenter, () => {
  let channels: Map<string, FakeStatusChannel>;
  let current: Map<string, NowPlaying>;
  let logger: RecordingLogger;
  let presenter: VoiceStatusPresenter;
  let voice: FakeStatusChannel;

  function start(nowPlaying: NowPlaying, guildId = GUILD): void {
    current.set(guildId, nowPlaying);
    presenter.trackStarted(guildId);
  }

  function end(): void {
    current.delete(GUILD);
    presenter.playbackEnded(GUILD);
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    voice = new FakeStatusChannel();
    channels = new Map([
      [OTHER_VOICE_CHANNEL, new FakeStatusChannel()],
      [VOICE_CHANNEL, voice],
    ]);
    current = new Map();
    logger = new RecordingLogger();
    presenter = new VoiceStatusPresenter({
      channels: (id) => channels.get(id),
      logger,
      nowPlaying: (guildId) => current.get(guildId),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the playing track once the update delay has passed', async () => {
    start(playing());
    await vi.advanceTimersByTimeAsync(STATUS_UPDATE_DELAY_MS - 1);

    expect(voice.statuses).toEqual([]);

    await vi.advanceTimersByTimeAsync(1);

    expect(voice.statuses).toEqual(['🎶 Track aaaaaaaaaaa']);
  });

  it('turns a burst of track starts into one update', async () => {
    start(playing());
    start(playing({ track: makeTrack({ id: 'bbbbbbbbbbb' }) }));
    start(playing({ track: makeTrack({ id: 'ccccccccccc' }) }));
    await settle();

    expect(voice.statuses).toEqual(['🎶 Track ccccccccccc']);
  });

  it('shows when the song is paused and when it plays again', async () => {
    start(playing());
    await settle();
    current.set(GUILD, playing({ paused: true }));
    presenter.playbackChanged(GUILD);
    await settle();
    current.set(GUILD, playing());
    presenter.playbackChanged(GUILD);
    await settle();

    expect(voice.statuses).toEqual([
      '🎶 Track aaaaaaaaaaa',
      '⏸️ Track aaaaaaaaaaa',
      '🎶 Track aaaaaaaaaaa',
    ]);
  });

  it('sends nothing for a change that leaves the status as it is', async () => {
    start(playing());
    await settle();
    presenter.playbackChanged(GUILD);

    expect(vi.getTimerCount()).toBe(0);
    expect(voice.statuses).toEqual(['🎶 Track aaaaaaaaaaa']);
  });

  it('clears the status when playback ends', async () => {
    start(playing());
    await settle();
    end();
    await settle();

    expect(voice.statuses).toEqual(['🎶 Track aaaaaaaaaaa', null]);
  });

  it('sends nothing for playback that ends before its status was shown', async () => {
    start(playing());
    end();
    await settle();

    expect(voice.statuses).toEqual([]);
  });

  it('shows nothing while Saturn is in no voice channel', async () => {
    start(playing({ channelId: undefined }));
    await settle();

    expect(vi.getTimerCount()).toBe(0);
    expect(voice.statuses).toEqual([]);
  });

  it('moves the status when Saturn is moved to another channel', async () => {
    start(playing());
    await settle();
    current.set(GUILD, playing({ channelId: OTHER_VOICE_CHANNEL }));
    presenter.playbackChanged(GUILD);
    await settle();

    expect(voice.statuses).toEqual(['🎶 Track aaaaaaaaaaa', null]);
    expect(channels.get(OTHER_VOICE_CHANNEL)?.statuses).toEqual(['🎶 Track aaaaaaaaaaa']);
  });

  it('logs once per channel where it may not show a status, and sends nothing there', async () => {
    voice.canShowStatus = false;
    start(playing());
    await settle();
    start(playing({ track: makeTrack({ id: 'bbbbbbbbbbb' }) }));
    await settle();

    expect(voice.statuses).toEqual([]);
    expect(logger.entries).toEqual([
      {
        context: { channelId: VOICE_CHANNEL, guildId: GUILD },
        level: 'info',
        message: 'voice channel status not permitted',
      },
    ]);
  });

  it('sends nothing to a channel it cannot find', async () => {
    channels.delete(VOICE_CHANNEL);
    start(playing());
    await settle();

    expect(logger.entries).toEqual([]);
  });

  it('logs a failed update and shows the next track', async () => {
    const failure = new Error('Missing Permissions');
    voice.failWith = failure;
    start(playing());
    await settle();
    voice.failWith = undefined;
    start(playing({ track: makeTrack({ id: 'bbbbbbbbbbb' }) }));
    await settle();

    expect(logger.contextOf('warn', 'voice channel status update failed')).toEqual({
      channelId: VOICE_CHANNEL,
      err: failure,
      guildId: GUILD,
    });
    expect(voice.statuses).toEqual(['🎶 Track bbbbbbbbbbb']);
  });

  it('keeps one update in flight, then sends the latest status', async () => {
    voice.held = true;
    start(playing());
    await settle();
    start(playing({ track: makeTrack({ id: 'bbbbbbbbbbb' }) }));
    start(playing({ track: makeTrack({ id: 'ccccccccccc' }) }));
    await settle();

    expect(voice.statuses).toEqual(['🎶 Track aaaaaaaaaaa']);

    voice.release();
    await vi.advanceTimersByTimeAsync(0);

    expect(voice.statuses).toEqual(['🎶 Track aaaaaaaaaaa', '🎶 Track ccccccccccc']);
  });

  it('clears every status it shows when closed, without waiting', async () => {
    start(playing());
    start(playing({ channelId: OTHER_VOICE_CHANNEL }), OTHER_GUILD);
    await settle();
    current.set(GUILD, playing({ paused: true }));
    presenter.playbackChanged(GUILD);

    await presenter.close();

    expect(vi.getTimerCount()).toBe(0);
    expect(voice.statuses).toEqual(['🎶 Track aaaaaaaaaaa', null]);
    expect(channels.get(OTHER_VOICE_CHANNEL)?.statuses).toEqual(['🎶 Track aaaaaaaaaaa', null]);
  });
});

describe(statusText, () => {
  it.each([
    [false, '🎶 Track aaaaaaaaaaa'],
    [true, '⏸️ Track aaaaaaaaaaa'],
  ])('marks a paused song (%s)', (paused, text) => {
    expect(statusText(playing({ paused }))).toBe(text);
  });
});
