import { setTimeout as sleep } from 'node:timers/promises';

import {
  AudioPlayerStatus,
  createAudioPlayer,
  entersState,
  NoSubscriberBehavior,
  VoiceConnectionDisconnectReason,
  VoiceConnectionStatus,
} from '@discordjs/voice';
import type { AudioPlayer, AudioPlayerPlayingState } from '@discordjs/voice';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AudioStreamError, VoiceConnectionError } from '../../../../src/application/errors.ts';
import {
  DiscordAudioSession,
  prepareAudioResources,
} from '../../../../src/infrastructure/audio/DiscordAudioSession.ts';
import { fakeFfmpeg, FRAME_MS, oggOpus, oggOpusHeaders } from '../../../fixtures/audio.ts';
import type { FakeFfmpeg } from '../../../fixtures/audio.ts';
import { RecordingLogger } from '../../../fixtures/fakes.ts';
import {
  FakeVoiceConnection,
  RecordingVoiceMetrics,
  StreamSource,
} from '../../../fixtures/voice.ts';

const RECONNECT_TIMEOUT_MS = 50;
const READY_TIMEOUT_MS = 100;
const REJOIN_DELAY_MS = 10;
const START_TIMEOUT_MS = 1000;

function expectGrowingGaps(times: readonly number[]): void {
  for (const [index, time] of times.slice(1).entries()) {
    expect(time - (times[index] ?? 0)).toBeGreaterThanOrEqual((index + 2) * REJOIN_DELAY_MS - 2);
  }
}

describe(DiscordAudioSession, () => {
  let connection: FakeVoiceConnection;
  let player: AudioPlayer;
  let statuses: AudioPlayerStatus[];
  let lost: Error[];
  let sessions: DiscordAudioSession[];
  let logger: RecordingLogger;
  let metrics: RecordingVoiceMetrics;

  function createSession(ffmpeg: FakeFfmpeg = 'passthrough', passthrough = false) {
    const session = new DiscordAudioSession({
      bitrateKbps: 64,
      connection: connection.asConnection(),
      ffmpegPath: fakeFfmpeg(ffmpeg),
      logger,
      metrics,
      onLost: (error) => {
        lost.push(error);
      },
      passthrough,
      player,
      readyTimeoutMs: READY_TIMEOUT_MS,
      reconnectTimeoutMs: RECONNECT_TIMEOUT_MS,
      rejoinDelayMs: REJOIN_DELAY_MS,
      startTimeoutMs: START_TIMEOUT_MS,
    });
    sessions.push(session);
    return session;
  }

  async function argumentsFor(
    source: StreamSource,
    { passthrough = false, startMs }: { passthrough?: boolean; startMs?: number } = {},
  ): Promise<string> {
    const session = createSession('echo-arguments', passthrough);
    const error: unknown = await session
      .play(source, new AbortController().signal, startMs)
      .catch((error: unknown) => error);
    expect(error).toBeInstanceOf(AudioStreamError);
    return (error as Error).message;
  }

  // @discordjs/voice runs `ffmpeg -h` synchronously when it builds its first resource. Do it
  // here, where it does not count against the first track's start deadline.
  beforeAll(() => {
    prepareAudioResources();
  });

  beforeEach(() => {
    connection = new FakeVoiceConnection();
    connection.setStatus(VoiceConnectionStatus.Ready);
    player = createAudioPlayer({
      behaviors: { maxMissedFrames: 5, noSubscriber: NoSubscriberBehavior.Play },
    });
    statuses = [];
    player.on('stateChange', (_, next) => {
      statuses.push(next.status);
    });
    lost = [];
    sessions = [];
    logger = new RecordingLogger();
    metrics = new RecordingVoiceMetrics();
  });

  afterEach(() => {
    for (const session of sessions) session.destroy();
    player.stop(true);
  });

  describe('playback', () => {
    it('plays a track until its stream ends', async () => {
      const session = createSession();
      const source = new StreamSource(oggOpus(10));

      await session.play(source, new AbortController().signal);

      expect(statuses).toEqual([
        AudioPlayerStatus.Buffering,
        AudioPlayerStatus.Playing,
        AudioPlayerStatus.Idle,
      ]);
      expect(source.stream?.destroyed).toBe(true);
      expect(source.signals[0]?.aborted).toBe(true);
    });

    it('plays consecutive tracks on the same connection', async () => {
      const session = createSession();
      const signal = new AbortController().signal;

      await session.play(new StreamSource(oggOpus(5)), signal);
      await session.play(new StreamSource(oggOpus(5)), signal);

      expect(statuses.filter((status) => status === AudioPlayerStatus.Playing)).toHaveLength(2);
      expect(connection.subscriptions).toHaveLength(1);
    });

    it('pauses and resumes the current track', async () => {
      const session = createSession();
      const playback = session.play(new StreamSource(oggOpus(15)), new AbortController().signal);
      await entersState(player, AudioPlayerStatus.Playing, 2000);

      expect(session.pause()).toBe(true);
      expect(player.state.status).toBe(AudioPlayerStatus.Paused);
      await sleep(400);
      expect(player.state.status).toBe(AudioPlayerStatus.Paused);

      expect(session.resume()).toBe(true);
      expect(player.state.status).toBe(AudioPlayerStatus.Playing);
      await expect(playback).resolves.toBeUndefined();
    });

    it('logs how long the audio took to start, once per track', async () => {
      const session = createSession();
      const playback = session.play(new StreamSource(oggOpus(15)), new AbortController().signal);
      await entersState(player, AudioPlayerStatus.Playing, 2000);

      session.pause();
      session.resume();
      await playback;

      const logged = logger.at('info');
      expect(logged).toMatchObject([{ message: 'audio started' }]);
      expect(logged[0]?.context.startMs).toBeTypeOf('number');
      expect(metrics.audioStarts).toEqual([{ ms: logged[0]?.context.startMs, preloaded: false }]);
    });

    it('applies a pause requested before the track starts playing', async () => {
      const session = createSession();
      const playback = session.play(new StreamSource(oggOpus(10)), new AbortController().signal);

      expect(session.pause()).toBe(true);
      await entersState(player, AudioPlayerStatus.Paused, 2000);

      session.resume();
      await expect(playback).resolves.toBeUndefined();
    });

    it('reports how much of the current track has played', async () => {
      const session = createSession();
      expect(session.elapsedMs).toBe(0);

      const playback = session.play(new StreamSource(oggOpus(15)), new AbortController().signal);
      await entersState(player, AudioPlayerStatus.Playing, 2000);
      const { resource } = player.state as AudioPlayerPlayingState;
      await vi.waitFor(() => {
        expect(session.elapsedMs).toBeGreaterThan(0);
      });
      expect(session.elapsedMs).toBe(resource.playbackDuration);

      await playback;
      expect(session.elapsedMs).toBe(0);
    });

    it('refuses controls when no track is in progress', async () => {
      const session = createSession();
      const controls: boolean[] = [];
      player.on('stateChange', (_, next) => {
        if (next.status === AudioPlayerStatus.Idle)
          controls.push(session.pause(), session.resume());
      });

      expect(session.pause()).toBe(false);
      await session.play(new StreamSource(oggOpus(5)), new AbortController().signal);

      expect(controls).toEqual([false, false]);
      expect(session.resume()).toBe(false);
      expect(statuses).not.toContain(AudioPlayerStatus.Paused);
    });

    it('starts the next track unpaused', async () => {
      const session = createSession();
      const controller = new AbortController();
      const first = session.play(new StreamSource(oggOpus(500)), controller.signal);
      await entersState(player, AudioPlayerStatus.Playing, 2000);
      session.pause();
      controller.abort();
      await first;

      await session.play(new StreamSource(oggOpus(5)), new AbortController().signal);

      expect(statuses.at(-2)).toBe(AudioPlayerStatus.Playing);
    });

    it('rejects a second concurrent track', async () => {
      const session = createSession();
      const controller = new AbortController();
      const first = session.play(new StreamSource(oggOpus(500)), controller.signal);

      await expect(session.play(new StreamSource(oggOpus(5)), controller.signal)).rejects.toThrow(
        new AudioStreamError('A track is already playing'),
      );
      controller.abort();
      await first;
    });
  });

  describe('encoding', () => {
    it('copies Opus sources instead of encoding them again', async () => {
      const source = new StreamSource(oggOpus(5), { opus: true });

      await expect(argumentsFor(source, { passthrough: true })).resolves.toContain(
        '-i pipe:0 -vn -c:a copy -page_duration',
      );
    });

    it.each([
      ['a source that is not Opus', true, false],
      ['every source without passthrough', false, true],
    ])('encodes %s at the channel bitrate', async (_, passthrough, opus) => {
      const source = new StreamSource(oggOpus(5), { opus });

      await expect(argumentsFor(source, { passthrough })).resolves.toContain(
        '-c:a libopus -b:a 64k',
      );
    });

    it('starts a track partway through, keeping the input timestamps to cut it there', async () => {
      const source = new StreamSource(oggOpus(5));

      const message = await argumentsFor(source, { startMs: 61_500 });

      expect(message).toContain('-copyts -i pipe:0 -vn -ss 61.500 -c:a libopus');
      expect(source.starts).toEqual([61_500]);
    });

    it('counts the position from where the track started', async () => {
      const session = createSession();

      const playback = session.play(
        new StreamSource(oggOpus(15)),
        new AbortController().signal,
        60_000,
      );
      await entersState(player, AudioPlayerStatus.Playing, 2000);
      const { resource } = player.state as AudioPlayerPlayingState;
      await vi.waitFor(() => {
        expect(session.elapsedMs).toBeGreaterThan(60_000);
      });
      expect(session.elapsedMs).toBe(60_000 + resource.playbackDuration);
      expect(logger.contextOf('info', 'audio started')).toMatchObject({
        passthrough: false,
        positionMs: 60_000,
      });

      await playback;
      expect(session.elapsedMs).toBe(0);
    });

    it('opens a preloaded source again to start it partway through', async () => {
      const session = createSession();
      const source = new StreamSource(oggOpus(5));
      session.preload(source, new AbortController().signal);

      await session.play(source, new AbortController().signal, 5000);

      expect(source.starts).toEqual([0, 5000]);
      expect(source.signals[0]?.aborted).toBe(true);
      expect(logger.contextOf('info', 'audio started')?.preloaded).toBe(false);
      expect(metrics.audioStarts).toMatchObject([{ preloaded: false }]);
    });
  });

  describe('preload', () => {
    it('starts a preloaded track without buffering', async () => {
      const session = createSession();
      const signal = new AbortController().signal;
      const first = session.play(new StreamSource(oggOpus(25)), signal);
      const next = new StreamSource(oggOpus(5));
      session.preload(next, new AbortController().signal);
      await vi.waitFor(() => {
        expect(next.stream?.readableLength).toBe(0);
      });
      await first;

      await session.play(next, signal);

      expect(statuses).toEqual([
        AudioPlayerStatus.Buffering,
        AudioPlayerStatus.Playing,
        AudioPlayerStatus.Idle,
        AudioPlayerStatus.Playing,
        AudioPlayerStatus.Idle,
      ]);
      expect(next.streams).toHaveLength(1);
      expect(next.signals[0]?.aborted).toBe(true);
      expect(logger.at('info').map(({ context }) => context.preloaded)).toEqual([false, true]);
      expect(metrics.audioStarts.map(({ preloaded }) => preloaded)).toEqual([false, true]);
    });

    it('keeps a preload that play takes over when its signal aborts', async () => {
      const session = createSession();
      const source = new StreamSource(oggOpus(25));
      const preload = new AbortController();
      session.preload(source, preload.signal);

      const playback = session.play(source, new AbortController().signal);
      await entersState(player, AudioPlayerStatus.Playing, 2000);
      preload.abort();

      await expect(playback).resolves.toBeUndefined();
      expect(source.streams).toHaveLength(1);
      expect(statuses.at(-1)).toBe(AudioPlayerStatus.Idle);
    });

    it('releases the preload when its signal aborts', () => {
      const session = createSession();
      const source = new StreamSource(oggOpus(5), { end: false });
      const preload = new AbortController();
      session.preload(source, preload.signal);

      preload.abort();

      expect(source.signals[0]?.aborted).toBe(true);
      expect(source.stream?.destroyed).toBe(true);
    });

    it('holds one preload, releasing the previous one', () => {
      const session = createSession();
      const replaced = new StreamSource(oggOpus(5), { end: false });
      const signal = new AbortController().signal;

      session.preload(replaced, signal);
      session.preload(new StreamSource(oggOpus(5)), signal);

      expect(replaced.stream?.destroyed).toBe(true);
    });

    it('releases the preload when another track plays', async () => {
      const session = createSession();
      const unused = new StreamSource(oggOpus(5), { end: false });
      const other = new StreamSource(oggOpus(5));
      session.preload(unused, new AbortController().signal);

      await session.play(other, new AbortController().signal);

      expect(unused.stream?.destroyed).toBe(true);
      expect(other.streams).toHaveLength(1);
    });

    it('opens the source again when its preload failed', async () => {
      const session = createSession();
      const source = new StreamSource(oggOpus(5));
      session.preload(source, new AbortController().signal);
      source.stream?.destroy(new Error('connection reset'));
      await vi.waitFor(() => {
        expect(logger.contextOf('warn', 'track preload failed')).toBeDefined();
      });

      await expect(session.play(source, new AbortController().signal)).resolves.toBeUndefined();
      expect(source.streams).toHaveLength(2);
    });

    it('fails like any track when the preloaded audio cannot be demuxed', async () => {
      const session = createSession();
      const source = new StreamSource(Buffer.alloc(4096, 1));
      session.preload(source, new AbortController().signal);
      await sleep(300);

      await expect(session.play(source, new AbortController().signal)).rejects.toThrow(
        new AudioStreamError('Audio playback failed'),
      );
    });

    it('releases the preload when destroyed and ignores later ones', () => {
      const session = createSession();
      const source = new StreamSource(oggOpus(5), { end: false });
      session.preload(source, new AbortController().signal);

      session.destroy();
      const late = new StreamSource(oggOpus(5));
      session.preload(late, new AbortController().signal);

      expect(source.stream?.destroyed).toBe(true);
      expect(late.streams).toHaveLength(0);
    });
  });

  describe('cancellation', () => {
    it('stops playback and releases the stream when aborted', async () => {
      const session = createSession();
      const controller = new AbortController();
      const source = new StreamSource(oggOpus(500));
      const playback = session.play(source, controller.signal);
      await entersState(player, AudioPlayerStatus.Playing, 2000);

      controller.abort();

      await expect(playback).resolves.toBeUndefined();
      expect(player.state.status).toBe(AudioPlayerStatus.Idle);
      expect(source.stream?.destroyed).toBe(true);
      expect(source.signals[0]?.aborted).toBe(true);
    });

    it('does not open the source when already aborted', async () => {
      const session = createSession();
      const source = new StreamSource(oggOpus(5));

      await session.play(source, AbortSignal.abort());

      expect(source.streams).toHaveLength(0);
      expect(statuses).toEqual([]);
    });
  });

  describe('stream failures', () => {
    it('rejects when FFmpeg fails', async () => {
      const session = createSession('failing');
      const source = new StreamSource(oggOpus(50), { end: false });

      await expect(session.play(source, new AbortController().signal)).rejects.toThrow(
        AudioStreamError,
      );
      expect(player.state.status).toBe(AudioPlayerStatus.Idle);
      expect(source.stream?.destroyed).toBe(true);
    });

    it('rejects when the source stream fails mid-track', async () => {
      const session = createSession();
      const source = new StreamSource(oggOpus(500).subarray(0, 600), { end: false });
      const playback = session.play(source, new AbortController().signal);

      source.stream?.destroy(new Error('connection reset'));

      await expect(playback).rejects.toThrow(new AudioStreamError('Audio source stream failed'));
      expect(player.state.status).toBe(AudioPlayerStatus.Idle);
    });

    it('plays the buffered audio before reporting a source failure', async () => {
      const frames = 50;
      const session = createSession();
      const source = new StreamSource(oggOpus(frames), { end: false });
      const playback = session.play(source, new AbortController().signal);
      await entersState(player, AudioPlayerStatus.Playing, 2000);
      const { resource } = player.state as AudioPlayerPlayingState;

      source.stream?.destroy(new Error('connection reset'));

      await expect(playback).rejects.toThrow(new AudioStreamError('Audio source stream failed'));
      expect(resource.playbackDuration).toBe(frames * FRAME_MS);
    });

    it('rejects when the stream stops delivering audio', async () => {
      const session = createSession();
      const source = new StreamSource(oggOpusHeaders(), { end: false });
      const playback = session.play(source, new AbortController().signal);
      source.stream?.write(oggOpus(5).subarray(oggOpusHeaders().length));

      await expect(playback).rejects.toThrow(new AudioStreamError('Audio stream stalled'));
      expect(source.stream?.destroyed).toBe(true);
    });

    it('rejects when the stream delivers no audio before the start deadline', async () => {
      const session = createSession();
      const source = new StreamSource(Buffer.alloc(0), { end: false });

      await expect(session.play(source, new AbortController().signal)).rejects.toThrow(
        new AudioStreamError('Audio stream did not start'),
      );
      expect(player.state.status).toBe(AudioPlayerStatus.Idle);
      expect(source.stream?.destroyed).toBe(true);
    });

    it('keeps playing past the start deadline once audio arrived', async () => {
      const session = createSession();
      const source = new StreamSource(oggOpus(START_TIMEOUT_MS / FRAME_MS + 25));

      await expect(session.play(source, new AbortController().signal)).resolves.toBeUndefined();
    });

    it('rejects when the audio cannot be demuxed', async () => {
      const session = createSession();
      const source = new StreamSource(Buffer.alloc(4096, 1));

      await expect(session.play(source, new AbortController().signal)).rejects.toThrow(
        new AudioStreamError('Audio playback failed'),
      );
    });
  });

  describe('destroy', () => {
    it('ends playback, unsubscribes and disconnects once', async () => {
      const session = createSession();
      const playback = session.play(new StreamSource(oggOpus(500)), new AbortController().signal);
      await entersState(player, AudioPlayerStatus.Playing, 2000);

      session.destroy();
      session.destroy();

      await expect(playback).resolves.toBeUndefined();
      expect(player.state.status).toBe(AudioPlayerStatus.Idle);
      expect(connection.subscriptions[0]?.unsubscribed).toBe(true);
      expect(connection.destroyCount).toBe(1);
      expect(lost).toEqual([]);
      await expect(
        session.play(new StreamSource(oggOpus(5)), new AbortController().signal),
      ).rejects.toThrow(VoiceConnectionError);
    });

    it('removes every listener it added', () => {
      const events = ['stateChange', 'error'] as const;
      const before = events.map((event) => player.listenerCount(event));
      const connectionListeners = connection.listenerCount('stateChange');

      createSession().destroy();

      expect(events.map((event) => player.listenerCount(event))).toEqual(before);
      expect(connection.listenerCount('stateChange')).toBe(connectionListeners);
    });

    it('refuses a connection that is already destroyed', () => {
      connection.destroy();

      expect(() => createSession()).toThrow(VoiceConnectionError);
    });
  });

  describe('connection recovery', () => {
    const closedByDiscord = {
      closeCode: 4014,
      reason: VoiceConnectionDisconnectReason.WebSocketClose,
    };
    const gatewayUnavailable = { reason: VoiceConnectionDisconnectReason.AdapterUnavailable };

    it('keeps the session when Discord moves it to another channel', async () => {
      const session = createSession();
      expect(session.channelId).toBe('voice-1');

      connection.setStatus(VoiceConnectionStatus.Disconnected, closedByDiscord);
      await sleep(RECONNECT_TIMEOUT_MS / 2);
      connection.joinConfig.channelId = 'voice-2';
      connection.setStatus(VoiceConnectionStatus.Connecting);
      await sleep(READY_TIMEOUT_MS / 2);
      connection.setStatus(VoiceConnectionStatus.Ready);
      await sleep(READY_TIMEOUT_MS + RECONNECT_TIMEOUT_MS);

      expect(lost).toEqual([]);
      expect(connection.rejoins).toEqual([]);
      expect(connection.destroyCount).toBe(0);
      expect(session.channelId).toBe('voice-2');
    });

    it('reports the session lost when Discord closes it and does not reconnect', async () => {
      const session = createSession();
      const playback = session.play(new StreamSource(oggOpus(500)), new AbortController().signal);
      await entersState(player, AudioPlayerStatus.Playing, 2000);

      connection.setStatus(VoiceConnectionStatus.Disconnected, closedByDiscord);
      await sleep(RECONNECT_TIMEOUT_MS * 2);

      expect(lost).toHaveLength(1);
      expect(lost[0]).toBeInstanceOf(VoiceConnectionError);
      expect(connection.rejoins).toEqual([]);
      expect(connection.destroyCount).toBe(1);
      await expect(playback).resolves.toBeUndefined();
    });

    it('rejoins after any other disconnect', async () => {
      createSession();

      connection.setStatus(VoiceConnectionStatus.Disconnected, gatewayUnavailable);
      await vi.waitFor(() => {
        expect(connection.rejoins).toHaveLength(1);
      });
      connection.setStatus(VoiceConnectionStatus.Ready);
      await sleep(READY_TIMEOUT_MS * 2);

      expect(lost).toEqual([]);
      expect(connection.destroyCount).toBe(0);
    });

    it('retries rejoining, waiting longer each time, until the gateway accepts', async () => {
      createSession();
      connection.failingRejoins = 3;

      connection.setStatus(VoiceConnectionStatus.Disconnected, gatewayUnavailable);
      await vi.waitFor(() => {
        expect(connection.state.status).toBe(VoiceConnectionStatus.Signalling);
      });
      connection.setStatus(VoiceConnectionStatus.Ready);
      await sleep(READY_TIMEOUT_MS * 2);

      expect(connection.rejoins).toHaveLength(4);
      expectGrowingGaps(connection.rejoins);
      expect(lost).toEqual([]);
      expect(logger.at('warn').map(({ context, message }) => [message, context])).toEqual(
        [1, 2, 3, 4].map((attempt) => ['voice connection rejoining', { attempt }]),
      );
      expect(metrics.rejoins).toBe(4);
    });

    it('reports the session lost after five failed rejoins', async () => {
      createSession();
      connection.failingRejoins = Infinity;

      connection.setStatus(VoiceConnectionStatus.Disconnected, gatewayUnavailable);
      await vi.waitFor(() => {
        expect(lost).toHaveLength(1);
      });

      expect(lost[0]).toBeInstanceOf(VoiceConnectionError);
      expect(connection.rejoins).toHaveLength(5);
      expectGrowingGaps(connection.rejoins);
      expect(connection.destroyCount).toBe(1);
    });

    it('runs one recovery at a time', async () => {
      createSession();
      connection.failingRejoins = 1;

      connection.setStatus(VoiceConnectionStatus.Disconnected, gatewayUnavailable);
      connection.setStatus(VoiceConnectionStatus.Disconnected, gatewayUnavailable);
      await vi.waitFor(() => {
        expect(connection.state.status).toBe(VoiceConnectionStatus.Signalling);
      });
      connection.setStatus(VoiceConnectionStatus.Ready);
      await sleep(REJOIN_DELAY_MS * 3);

      expect(connection.rejoins).toHaveLength(2);
      expectGrowingGaps(connection.rejoins);
    });

    it('stops recovering once destroyed', async () => {
      const session = createSession();

      connection.setStatus(VoiceConnectionStatus.Disconnected, gatewayUnavailable);
      session.destroy();
      await sleep(REJOIN_DELAY_MS * 3);

      expect(connection.rejoins).toEqual([]);
      expect(lost).toEqual([]);
    });

    it('keeps the session when the connection reconnects on its own', async () => {
      createSession();

      connection.setStatus(VoiceConnectionStatus.Signalling);
      connection.setStatus(VoiceConnectionStatus.Connecting);
      await sleep(READY_TIMEOUT_MS / 2);
      connection.setStatus(VoiceConnectionStatus.Ready);
      await sleep(READY_TIMEOUT_MS * 2);

      expect(lost).toEqual([]);
      expect(connection.rejoins).toEqual([]);
    });

    it('reports the session lost when a reconnect never completes', async () => {
      createSession();

      connection.setStatus(VoiceConnectionStatus.Signalling);
      await sleep(READY_TIMEOUT_MS * 2);

      expect(lost).toHaveLength(1);
      expect(connection.destroyCount).toBe(1);
    });

    it('reports the session lost when the connection is destroyed elsewhere', () => {
      createSession();

      connection.setStatus(VoiceConnectionStatus.Destroyed);

      expect(lost).toEqual([new VoiceConnectionError('Voice connection was destroyed')]);
      expect(connection.destroyCount).toBe(0);
    });
  });
});
