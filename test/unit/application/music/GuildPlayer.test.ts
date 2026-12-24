import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  AlreadyPlayingError,
  EmptyPlaylistError,
  InvalidTrackUrlError,
  NoPreviousTrackError,
  NoSuggestionsError,
  NotListeningError,
  NotRequesterError,
  PlaybackCancelledError,
  PlayerUnavailableError,
  QueueFullError,
  QueuePositionError,
  RequestNotFoundError,
  SeekPositionError,
  SeekUnavailableError,
  TrackResolutionError,
  TrackUnavailableError,
  VoiceConnectionError,
} from '../../../../src/application/errors.ts';
import { GuildPlayer } from '../../../../src/application/music/GuildPlayer.ts';
import {
  EMPTY_CHANNEL_TIMEOUT_MS,
  HISTORY_LENGTH,
  MAX_QUEUE_LENGTH,
  PRELOAD_LEAD_MS,
} from '../../../../src/application/music/limits.ts';
import type { PlayRequest } from '../../../../src/application/music/requests.ts';
import type { TrackAlternative } from '../../../../src/application/ports/TrackResolver.ts';
import {
  FakeResolver,
  FakeVoiceConnector,
  flush,
  RecordingLogger,
  RecordingObserver,
  trackUrl,
} from '../../../fixtures/fakes.ts';
import { makeTrack } from '../../../fixtures/tracks.ts';

/** When the window for preloading opens during a track of the default length. */
const PRELOAD_DUE_MS = 213_000 - PRELOAD_LEAD_MS;

const PLAYLIST_URL = 'https://www.youtube.com/playlist?list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI';

function alternative(id: string): TrackAlternative {
  return { artist: undefined, durationMs: 200_000, title: `Like ${id}`, url: trackUrl(id) };
}

function playlistRequest(next = false): PlayRequest {
  return { next, query: PLAYLIST_URL, requestedBy: 'user', voiceChannelId: 'voice-1' };
}

function request(id: string): PlayRequest {
  return { query: trackUrl(id), requestedBy: 'user', voiceChannelId: 'voice-1' };
}

describe(GuildPlayer, () => {
  let resolver: FakeResolver;
  let voice: FakeVoiceConnector;
  let logger: RecordingLogger;
  let onIdle: ReturnType<typeof vi.fn<() => void>>;
  let player: GuildPlayer;

  beforeEach(() => {
    resolver = new FakeResolver();
    voice = new FakeVoiceConnector();
    logger = new RecordingLogger();
    onIdle = vi.fn<() => void>();
    player = new GuildPlayer({
      guildId: 'guild-1',
      logger,
      onIdle,
      resolver,
      suggester: resolver,
      voice,
    });
  });

  function session() {
    const current = voice.lastSession;
    if (current === undefined) throw new Error('no voice session');
    return current;
  }

  function reachPreloadWindow(): void {
    session().elapsedMs = PRELOAD_DUE_MS;
    vi.advanceTimersByTime(PRELOAD_DUE_MS);
  }

  function sourceOf(index: number) {
    const call = resolver.calls[index];
    if (call === undefined) throw new Error(`no resolve call ${index}`);
    return call.result.source;
  }

  async function drainWhileResolving(): Promise<{ second: Promise<unknown> }> {
    await player.play(request('aaaaaaaaaaa'));
    await flush();
    resolver.manual = true;
    const second = player.play(request('bbbbbbbbbbb'));
    await flush();
    session().current?.finish();
    await flush();
    return { second };
  }

  function playingId(): string | undefined {
    return player.state.status === 'playing' || player.state.status === 'paused'
      ? player.state.current.id
      : undefined;
  }

  function upcomingIds(): string[] {
    return player.upcoming.map(({ id }) => id);
  }

  function replay(...ids: string[]) {
    return player.replay({
      requestedBy: 'fan',
      tracks: ids.map((id) => makeTrack({ id, requestedBy: 'host' })),
      voiceChannelId: 'voice-1',
    });
  }

  function startRadio(played: readonly string[] = []) {
    return player.startRadio({
      played: played.map((id) => makeTrack({ id })),
      requestedBy: 'fan',
      seed: makeTrack({ id: 'bbbbbbbbbbb' }),
      voiceChannelId: 'voice-1',
    });
  }

  async function playAll(...ids: string[]): Promise<void> {
    for (const id of ids) await player.play(request(id));
    await flush();
  }

  async function requestTrack(id: string, durationMs?: number): Promise<string> {
    resolver.durationMs = durationMs;
    const result = await player.play(request(id));
    resolver.durationMs = undefined;
    await flush();
    return result.requestId;
  }

  function swapFor(requestId: string, userId = 'user') {
    return player.swap({
      query: trackUrl('zzzzzzzzzzz'),
      requestId,
      userId,
      voiceChannelId: 'voice-1',
    });
  }

  function suggest(...ids: string[]): void {
    resolver.suggestions = ids.map((id) => alternative(id));
  }

  async function finish(): Promise<void> {
    session().current?.finish();
    await flush();
  }

  /** Where each playback of the session started in its track. */
  function startsOf(): number[] {
    return session().playbacks.map(({ startMs }) => startMs);
  }

  /** Lets a playback that ignores its abort signal stop at last. */
  async function stopPlayback(index: number): Promise<void> {
    session().playbacks[index]?.finish();
    await flush();
  }

  /** The videos looked up so far, in order. */
  function lookedUp(): string[] {
    return resolver.calls.map(
      ({ request: { query } }) => URL.parse(query)?.searchParams.get('v') ?? '',
    );
  }

  async function playPlaylist(ids: readonly string[], next = false) {
    resolver.playlist = { ids, title: 'Road trip' };
    const result = await player.play(playlistRequest(next));
    await flush();
    return result;
  }

  async function goBack(): Promise<void> {
    expect(player.previous()).toBe(true);
    await flush();
  }

  describe('queue processing', () => {
    it('connects to the requester channel and starts the first track', async () => {
      const result = await player.play(request('aaaaaaaaaaa'));
      await flush();

      expect(result).toMatchObject({ status: 'playing', track: { id: 'aaaaaaaaaaa' } });
      expect(voice.calls[0]?.target).toEqual({ channelId: 'voice-1', guildId: 'guild-1' });
      expect(session().playbacks).toHaveLength(1);
      expect(player.state).toMatchObject({ current: { id: 'aaaaaaaaaaa' }, status: 'playing' });
    });

    it('joins the voice channel only once the track has resolved', async () => {
      resolver.manual = true;
      const play = player.play(request('aaaaaaaaaaa'));
      await flush();

      expect(voice.calls).toHaveLength(0);
      expect(player.isIdle).toBe(false);
      const call = resolver.calls[0];
      call?.deferred.resolve(call.result);

      await expect(play).resolves.toMatchObject({ status: 'playing' });
      expect(voice.calls).toHaveLength(1);
      expect(session().playbacks).toHaveLength(1);
    });

    it('shares the join with requests made while joining', async () => {
      voice.manual = true;
      const first = player.play(request('aaaaaaaaaaa'));
      const second = player.play(request('bbbbbbbbbbb'));
      await flush();
      voice.calls[0]?.deferred.resolve(session());

      await expect(first).resolves.toMatchObject({ status: 'playing' });
      await expect(second).resolves.toMatchObject({ position: 1, status: 'queued' });
      expect(voice.calls).toHaveLength(1);
    });

    it('joins for the next request when the first lookup fails', async () => {
      resolver.manual = true;
      const first = player.play(request('aaaaaaaaaaa'));
      const second = player.play(request('bbbbbbbbbbb'));
      await flush();

      resolver.calls[0]?.deferred.reject(new TrackUnavailableError('private'));
      await expect(first).rejects.toThrow(TrackUnavailableError);
      expect(voice.calls).toHaveLength(0);

      const call = resolver.calls[1];
      call?.deferred.resolve(call.result);
      await expect(second).resolves.toMatchObject({
        status: 'playing',
        track: { id: 'bbbbbbbbbbb' },
      });
      expect(voice.calls).toHaveLength(1);
    });

    it('queues later tracks with their positions and reuses the connection', async () => {
      await player.play(request('aaaaaaaaaaa'));

      await expect(player.play(request('bbbbbbbbbbb'))).resolves.toMatchObject({
        position: 1,
        status: 'queued',
      });
      await expect(player.play(request('ccccccccccc'))).resolves.toMatchObject({
        position: 2,
        status: 'queued',
      });
      expect(voice.calls).toHaveLength(1);
      expect(player.upcoming.map(({ id }) => id)).toEqual(['bbbbbbbbbbb', 'ccccccccccc']);
    });

    it('advances automatically and disconnects when the queue drains', async () => {
      await player.play(request('aaaaaaaaaaa'));
      await player.play(request('bbbbbbbbbbb'));
      await flush();

      session().current?.finish();
      await flush();
      expect(playingId()).toBe('bbbbbbbbbbb');
      expect(session().playbacks).toHaveLength(2);

      session().current?.finish();
      await flush();
      expect(player.state.status).toBe('idle');
      expect(session().destroyCount).toBe(1);
      expect(onIdle).toHaveBeenCalledOnce();
    });

    it('keeps the connection when the queue drains with a request in flight', async () => {
      const { second } = await drainWhileResolving();

      expect(player.state.status).toBe('waiting');
      expect(session().destroyed).toBe(false);
      expect(onIdle).not.toHaveBeenCalled();

      const call = resolver.calls[1];
      call?.deferred.resolve(call.result);

      await expect(second).resolves.toMatchObject({
        status: 'playing',
        track: { id: 'bbbbbbbbbbb' },
      });
      expect(voice.calls).toHaveLength(1);
      expect(session().playbacks).toHaveLength(2);
      expect(playingId()).toBe('bbbbbbbbbbb');
    });

    it('disconnects once the request it kept the connection for fails', async () => {
      const { second } = await drainWhileResolving();

      resolver.calls[1]?.deferred.reject(new TrackUnavailableError('not-found'));

      await expect(second).rejects.toThrow(TrackUnavailableError);
      expect(player.state.status).toBe('idle');
      expect(session().destroyCount).toBe(1);
      expect(onIdle).toHaveBeenCalledOnce();
    });

    it('resolves concurrent requests in parallel and enqueues them in arrival order', async () => {
      resolver.manual = true;
      const results = [
        player.play(request('aaaaaaaaaaa')),
        player.play(request('bbbbbbbbbbb')),
        player.play(request('ccccccccccc')),
      ];
      await flush();

      expect(resolver.calls).toHaveLength(3);
      for (const index of [2, 1, 0]) {
        const call = resolver.calls[index];
        call?.deferred.resolve(call.result);
        await flush();
      }

      await expect(Promise.all(results)).resolves.toMatchObject([
        { status: 'playing', track: { id: 'aaaaaaaaaaa' } },
        { position: 1, status: 'queued', track: { id: 'bbbbbbbbbbb' } },
        { position: 2, status: 'queued', track: { id: 'ccccccccccc' } },
      ]);
      expect(voice.calls).toHaveLength(1);
    });

    it('fails only the request whose lookup failed while waiting its turn', async () => {
      resolver.manual = true;
      const first = player.play(request('aaaaaaaaaaa'));
      const second = player.play(request('bbbbbbbbbbb'));
      await flush();

      resolver.calls[1]?.deferred.reject(new TrackUnavailableError('private'));
      await flush();
      const call = resolver.calls[0];
      call?.deferred.resolve(call.result);

      await expect(first).resolves.toMatchObject({ status: 'playing' });
      await expect(second).rejects.toThrow(TrackUnavailableError);
      expect(player.upcoming).toEqual([]);
    });

    it('skips a track whose stream fails and logs the failure', async () => {
      await player.play(request('aaaaaaaaaaa'));
      await player.play(request('bbbbbbbbbbb'));
      await flush();

      session().current?.fail(new Error('ffmpeg exited with code 1'));
      await flush();

      expect(playingId()).toBe('bbbbbbbbbbb');
      expect(logger.at('error')).toMatchObject([
        {
          context: { failure: 'playback', trackId: 'aaaaaaaaaaa' },
          message: 'track playback failed',
        },
      ]);
    });

    it('does not loop a track that failed to play', async () => {
      await player.play(request('aaaaaaaaaaa'));
      await player.play(request('bbbbbbbbbbb'));
      await flush();
      player.setLoop('queue');

      session().current?.fail(new Error('ffmpeg exited with code 1'));
      await flush();

      expect(playingId()).toBe('bbbbbbbbbbb');
      expect(upcomingIds()).toEqual([]);
    });
  });

  describe('queue limit', () => {
    beforeEach(() => {
      player = new GuildPlayer({
        guildId: 'guild-1',
        logger,
        maxQueueLength: 2,
        onIdle,
        resolver,
        suggester: resolver,
        voice,
      });
    });

    it('refuses requests once the queue is full', async () => {
      await player.play(request('aaaaaaaaaaa'));
      await player.play(request('bbbbbbbbbbb'));
      await player.play(request('ccccccccccc'));

      await expect(player.play(request('ddddddddddd'))).rejects.toThrow(QueueFullError);
      expect(resolver.calls).toHaveLength(3);
      expect(player.upcoming.map(({ id }) => id)).toEqual(['bbbbbbbbbbb', 'ccccccccccc']);
    });

    it('counts requests still resolving', async () => {
      resolver.manual = true;
      const pending = [player.play(request('aaaaaaaaaaa')), player.play(request('bbbbbbbbbbb'))];

      await expect(player.play(request('ccccccccccc'))).rejects.toThrow(QueueFullError);
      expect(resolver.calls).toHaveLength(2);
      player.stop();
      for (const play of pending) await expect(play).rejects.toThrow(PlaybackCancelledError);
    });

    it('accepts requests again once the queue has room', async () => {
      await player.play(request('aaaaaaaaaaa'));
      await player.play(request('bbbbbbbbbbb'));
      await player.play(request('ccccccccccc'));
      await flush();

      session().current?.finish();
      await flush();

      await expect(player.play(request('ddddddddddd'))).resolves.toMatchObject({
        position: 2,
        status: 'queued',
      });
    });
  });

  describe('voice channel', () => {
    const elsewhere: PlayRequest = { ...request('bbbbbbbbbbb'), voiceChannelId: 'voice-2' };

    it('reports the channel it is connecting to, then the one it is in', async () => {
      voice.manual = true;
      const play = player.play(request('aaaaaaaaaaa'));
      await flush();

      expect(player.channelId).toBe('voice-1');
      voice.calls[0]?.deferred.resolve(session());
      await play;
      session().channelId = 'voice-2';
      expect(player.channelId).toBe('voice-2');
      player.stop();
      expect(player.channelId).toBeUndefined();
    });

    it('refuses requests from another channel while connecting, before any lookup', async () => {
      voice.manual = true;
      const play = player.play(request('aaaaaaaaaaa'));
      await flush();

      await expect(player.play(elsewhere)).rejects.toThrow(NotListeningError);
      expect(resolver.calls).toHaveLength(1);
      player.stop();
      await expect(play).rejects.toThrow(PlaybackCancelledError);
    });

    it('refuses a request whose channel the bot left while it resolved', async () => {
      await player.play(request('aaaaaaaaaaa'));
      resolver.manual = true;
      const second = player.play(request('bbbbbbbbbbb'));
      await flush();

      session().channelId = 'voice-2';
      const call = resolver.calls[1];
      call?.deferred.resolve(call.result);

      await expect(second).rejects.toThrow(NotListeningError);
      expect(player.upcoming).toEqual([]);
    });

    it('refuses requests from another channel while the first one resolves', async () => {
      resolver.manual = true;
      const play = player.play(request('aaaaaaaaaaa'));
      await flush();

      expect(player.channelId).toBe('voice-1');
      await expect(player.play(elsewhere)).rejects.toThrow(NotListeningError);
      expect(resolver.calls).toHaveLength(1);
      player.stop();
      await expect(play).rejects.toThrow(PlaybackCancelledError);
    });

    it('frees the channel it reserved once every lookup has failed', async () => {
      resolver.failWith = new TrackUnavailableError('not-found');
      await expect(player.play(request('aaaaaaaaaaa'))).rejects.toThrow(TrackUnavailableError);
      expect(player.channelId).toBeUndefined();

      resolver.failWith = undefined;
      await expect(player.play(elsewhere)).resolves.toMatchObject({ status: 'playing' });
      expect(voice.calls.map(({ target }) => target.channelId)).toEqual(['voice-2']);
    });

    it('leaves when the bot was moved while joining for its first track', async () => {
      voice.manual = true;
      const play = player.play(request('aaaaaaaaaaa'));
      await flush();

      session().channelId = 'voice-2';
      voice.calls[0]?.deferred.resolve(session());

      await expect(play).rejects.toThrow(NotListeningError);
      expect(session().destroyed).toBe(true);
      expect(player.isIdle).toBe(true);
      expect(onIdle).toHaveBeenCalledOnce();
    });
  });

  describe('controls', () => {
    it('pauses and resumes the active session', async () => {
      await player.play(request('aaaaaaaaaaa'));
      await flush();

      expect(player.pause()).toBe(true);
      expect(player.state.status).toBe('paused');
      expect(session().paused).toBe(true);

      expect(player.resume()).toBe(true);
      expect(player.state.status).toBe('playing');
      expect(session().paused).toBe(false);
    });

    it('accepts repeated pause and resume like the reference implementation', async () => {
      await player.play(request('aaaaaaaaaaa'));
      await flush();

      expect(player.resume()).toBe(true);
      expect(player.pause()).toBe(true);
      expect(player.pause()).toBe(true);
      expect(player.state.status).toBe('paused');
    });

    it('ends rapid pause/resume sequences in the last requested state', async () => {
      await player.play(request('aaaaaaaaaaa'));
      await flush();

      for (let index = 0; index < 25; index++) {
        if (index % 2 === 0) player.pause();
        else player.resume();
      }

      expect(player.state.status).toBe('paused');
      expect(session().paused).toBe(true);
    });

    it('rejects controls while idle', () => {
      expect(player.pause()).toBe(false);
      expect(player.resume()).toBe(false);
      expect(player.skip()).toBe(false);
      expect(player.stop()).toBe(false);
    });

    it('refuses a pause between tracks instead of losing it', async () => {
      await player.play(request('aaaaaaaaaaa'));
      await player.play(request('bbbbbbbbbbb'));
      await flush();

      session().current?.finish();

      expect(player.pause()).toBe(false);
      expect(player.state.status).toBe('playing');
      await flush();
      expect(playingId()).toBe('bbbbbbbbbbb');
      expect(player.pause()).toBe(true);
      expect(session().paused).toBe(true);
    });

    it('refuses a resume between tracks', async () => {
      await player.play(request('aaaaaaaaaaa'));
      await player.play(request('bbbbbbbbbbb'));
      await flush();
      player.pause();

      session().current?.finish();

      expect(player.resume()).toBe(false);
      expect(player.state.status).toBe('paused');
      await flush();
      expect(player.state).toMatchObject({ current: { id: 'bbbbbbbbbbb' }, status: 'playing' });
      expect(session().paused).toBe(false);
    });

    it('rejects pause, resume and skip while connecting', async () => {
      voice.manual = true;
      void player.play(request('aaaaaaaaaaa')).catch(() => undefined);
      await flush();

      expect(player.state.status).toBe('connecting');
      expect(player.pause()).toBe(false);
      expect(player.resume()).toBe(false);
      expect(player.skip()).toBe(false);
    });

    it('skips to the next track', async () => {
      await player.play(request('aaaaaaaaaaa'));
      await player.play(request('bbbbbbbbbbb'));
      await flush();
      const first = session().current;

      expect(player.skip()).toBe(true);
      await flush();

      expect(first?.signal.aborted).toBe(true);
      expect(playingId()).toBe('bbbbbbbbbbb');
    });

    it('resumes playback when skipping from a paused track', async () => {
      await player.play(request('aaaaaaaaaaa'));
      await player.play(request('bbbbbbbbbbb'));
      await flush();
      player.pause();

      player.skip();
      await flush();

      expect(player.state).toMatchObject({ current: { id: 'bbbbbbbbbbb' }, status: 'playing' });
    });

    it('goes idle and disconnects when skipping the last track', async () => {
      await player.play(request('aaaaaaaaaaa'));
      await flush();

      expect(player.skip()).toBe(true);
      await flush();

      expect(player.state.status).toBe('idle');
      expect(session().destroyed).toBe(true);
    });

    it('advances exactly once when a skip races with the end of a track', async () => {
      await player.play(request('aaaaaaaaaaa'));
      await player.play(request('bbbbbbbbbbb'));
      await player.play(request('ccccccccccc'));
      await flush();

      session().current?.finish();
      player.skip();
      await flush();

      expect(playingId()).toBe('bbbbbbbbbbb');
      expect(player.upcoming.map(({ id }) => id)).toEqual(['ccccccccccc']);
    });
  });

  describe('now playing', () => {
    it('reports nothing while idle or connecting', async () => {
      expect(player.nowPlaying).toBeUndefined();

      voice.manual = true;
      void player.play(request('aaaaaaaaaaa')).catch(() => undefined);
      await flush();

      expect(player.state.status).toBe('connecting');
      expect(player.nowPlaying).toBeUndefined();
    });

    it('reports the current track, its elapsed time and whether it is paused', async () => {
      await playAll('aaaaaaaaaaa');
      session().elapsedMs = 42_000;

      expect(player.nowPlaying).toMatchObject({
        channelId: 'voice-1',
        elapsedMs: 42_000,
        paused: false,
        track: { id: 'aaaaaaaaaaa' },
      });

      player.pause();
      expect(player.nowPlaying).toMatchObject({ paused: true, track: { id: 'aaaaaaaaaaa' } });
    });
  });

  describe('queue edits', () => {
    it('queues a track ahead of the others when requested next', async () => {
      await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb');

      await expect(player.play({ ...request('ccccccccccc'), next: true })).resolves.toMatchObject({
        position: 1,
        status: 'queued',
      });
      expect(upcomingIds()).toEqual(['ccccccccccc', 'bbbbbbbbbbb']);
    });

    it('plays a track requested next at once when nothing is playing', async () => {
      await expect(player.play({ ...request('aaaaaaaaaaa'), next: true })).resolves.toMatchObject({
        status: 'playing',
      });
    });

    it('removes a queued track', async () => {
      await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc');

      expect(player.remove(1)).toMatchObject({ id: 'bbbbbbbbbbb' });
      expect(upcomingIds()).toEqual(['ccccccccccc']);
      expect(playingId()).toBe('aaaaaaaaaaa');
    });

    it('moves a queued track', async () => {
      await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc', 'ddddddddddd');

      expect(player.move(3, 1)).toMatchObject({ id: 'ddddddddddd' });
      expect(upcomingIds()).toEqual(['ddddddddddd', 'bbbbbbbbbbb', 'ccccccccccc']);
    });

    it('shuffles the queue', async () => {
      await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc', 'ddddddddddd');

      expect(player.shuffle()).toBe(true);
      expect(upcomingIds().toSorted((a, b) => a.localeCompare(b))).toEqual([
        'bbbbbbbbbbb',
        'ccccccccccc',
        'ddddddddddd',
      ]);
      expect(playingId()).toBe('aaaaaaaaaaa');
    });

    it('does not shuffle a single song', async () => {
      await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb');

      expect(player.shuffle()).toBe(false);
      expect(upcomingIds()).toEqual(['bbbbbbbbbbb']);
    });

    it('clears the queue but keeps the current track playing', async () => {
      await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc');

      expect(player.clear()).toBe(2);
      expect(upcomingIds()).toEqual([]);
      expect(playingId()).toBe('aaaaaaaaaaa');
      expect(session().destroyed).toBe(false);

      session().current?.finish();
      await flush();
      expect(player.state.status).toBe('idle');
    });

    it('skips to a queued track, dropping the tracks ahead of it', async () => {
      await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc', 'ddddddddddd');
      const first = session().current;

      expect(player.skipTo(2)).toMatchObject({ id: 'ccccccccccc' });
      await flush();

      expect(first?.signal.aborted).toBe(true);
      expect(playingId()).toBe('ccccccccccc');
      expect(upcomingIds()).toEqual(['ddddddddddd']);
    });

    it('rejects positions outside the queue and changes nothing', async () => {
      await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc');
      const current = session().current;

      expect(() => player.remove(3)).toThrow(expect.objectContaining({ size: 2 }));
      expect(() => player.move(1, 3)).toThrow(QueuePositionError);
      expect(() => player.move(0, 1)).toThrow(QueuePositionError);
      expect(() => player.skipTo(3)).toThrow(QueuePositionError);
      await flush();

      expect(current?.signal.aborted).toBe(false);
      expect(playingId()).toBe('aaaaaaaaaaa');
      expect(upcomingIds()).toEqual(['bbbbbbbbbbb', 'ccccccccccc']);
    });

    it('treats every position as outside an empty queue', async () => {
      await playAll('aaaaaaaaaaa');

      expect(() => player.remove(1)).toThrow(expect.objectContaining({ size: 0 }));
      expect(() => player.skipTo(1)).toThrow(QueuePositionError);
      expect(player.shuffle()).toBe(false);
      expect(player.clear()).toBe(0);
    });
  });

  describe('loop', () => {
    it('is refused while nothing plays', () => {
      expect(player.setLoop('track')).toBe(false);
    });

    it('replays a song that ended in a track loop, until skipped', async () => {
      await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb');
      expect(player.setLoop('track')).toBe(true);
      expect(player.nowPlaying?.loop).toBe('track');

      session().current?.finish();
      await flush();
      session().current?.finish();
      await flush();
      expect(session().playbacks.map(({ source }) => source)).toEqual([
        sourceOf(0),
        sourceOf(0),
        sourceOf(0),
      ]);
      expect(upcomingIds()).toEqual(['bbbbbbbbbbb']);

      player.skip();
      await flush();
      expect(playingId()).toBe('bbbbbbbbbbb');
      expect(upcomingIds()).toEqual([]);
    });

    it('puts songs that ended or were skipped at the end in a queue loop', async () => {
      await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb');
      player.setLoop('queue');

      session().current?.finish();
      await flush();
      expect(playingId()).toBe('bbbbbbbbbbb');
      expect(upcomingIds()).toEqual(['aaaaaaaaaaa']);

      player.skip();
      await flush();
      expect(playingId()).toBe('aaaaaaaaaaa');
      expect(upcomingIds()).toEqual(['bbbbbbbbbbb']);
    });

    it('never repeats a song that failed', async () => {
      await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb');
      player.setLoop('track');

      session().current?.fail(new Error('stream broke'));
      await flush();

      expect(playingId()).toBe('bbbbbbbbbbb');
      expect(upcomingIds()).toEqual([]);
    });

    it('keeps playing the only song of a queue loop', async () => {
      await playAll('aaaaaaaaaaa');
      player.setLoop('queue');

      session().current?.finish();
      await flush();

      expect(playingId()).toBe('aaaaaaaaaaa');
      expect(player.state.status).toBe('playing');
    });

    it('puts nothing back when playback stops, and starts over without a loop', async () => {
      await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb');
      player.setLoop('queue');

      player.stop();
      await flush();
      expect(upcomingIds()).toEqual([]);

      await playAll('ccccccccccc');
      expect(player.nowPlaying?.loop).toBe('off');
    });

    it('turns off, letting the queue run out', async () => {
      await playAll('aaaaaaaaaaa');
      player.setLoop('track');
      player.setLoop('off');

      session().current?.finish();
      await flush();

      expect(player.state.status).toBe('idle');
    });

    describe('preloading', () => {
      beforeEach(() => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      });

      afterEach(() => {
        vi.useRealTimers();
      });

      it('preloads the song a track loop replays', async () => {
        await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb');
        reachPreloadWindow();
        expect(session().preloaded).toBe(sourceOf(1));

        player.setLoop('track');
        expect(session().preloaded).toBe(sourceOf(0));

        session().current?.finish();
        await flush();
        expect(session().current?.source).toBe(sourceOf(0));
        expect(session().preloads.at(-1)?.signal.aborted).toBe(false);
      });

      it('preloads the first song again at the end of a queue loop', async () => {
        await playAll('aaaaaaaaaaa');
        player.setLoop('queue');
        reachPreloadWindow();

        expect(session().preloaded).toBe(sourceOf(0));
      });
    });
  });

  describe('previous', () => {
    it('is refused while nothing plays', () => {
      expect(player.previous()).toBe(false);
    });

    it('has nothing to go back to before a song ended', async () => {
      await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb');

      expect(player.nowPlaying?.hasPrevious).toBe(false);
      expect(() => player.previous()).toThrow(NoPreviousTrackError);
      expect(playingId()).toBe('aaaaaaaaaaa');
      expect(upcomingIds()).toEqual(['bbbbbbbbbbb']);
    });

    it('plays the song before the current one, then the current one again', async () => {
      await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc');
      await finish();
      expect(player.nowPlaying?.hasPrevious).toBe(true);
      const interrupted = session().current;

      await goBack();

      expect(interrupted?.signal.aborted).toBe(true);
      expect(playingId()).toBe('aaaaaaaaaaa');
      expect(session().current?.source).toBe(sourceOf(0));
      expect(upcomingIds()).toEqual(['bbbbbbbbbbb', 'ccccccccccc']);
      expect(player.nowPlaying?.hasPrevious).toBe(false);

      await finish();
      expect(playingId()).toBe('bbbbbbbbbbb');
      expect(upcomingIds()).toEqual(['ccccccccccc']);
      expect(player.nowPlaying?.hasPrevious).toBe(true);
    });

    it('goes back through skipped songs, newest first', async () => {
      await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc');
      player.skip();
      await flush();
      player.skip();
      await flush();

      await goBack();
      expect(playingId()).toBe('bbbbbbbbbbb');
      expect(upcomingIds()).toEqual(['ccccccccccc']);

      await goBack();
      expect(playingId()).toBe('aaaaaaaaaaa');
      expect(upcomingIds()).toEqual(['bbbbbbbbbbb', 'ccccccccccc']);
      expect(() => player.previous()).toThrow(NoPreviousTrackError);
    });

    it('steps back through a queue loop without playing a song twice', async () => {
      await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc');
      player.setLoop('queue');
      await finish();
      await finish();
      expect(upcomingIds()).toEqual(['aaaaaaaaaaa', 'bbbbbbbbbbb']);

      await goBack();
      expect(playingId()).toBe('bbbbbbbbbbb');
      expect(upcomingIds()).toEqual(['ccccccccccc', 'aaaaaaaaaaa']);

      await goBack();
      expect(playingId()).toBe('aaaaaaaaaaa');
      expect(upcomingIds()).toEqual(['bbbbbbbbbbb', 'ccccccccccc']);

      await finish();
      expect(playingId()).toBe('bbbbbbbbbbb');
      expect(upcomingIds()).toEqual(['ccccccccccc', 'aaaaaaaaaaa']);
    });

    it('skips the repeats of a track loop', async () => {
      await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc');
      await finish();
      player.setLoop('track');
      await finish();
      await finish();
      expect(playingId()).toBe('bbbbbbbbbbb');

      await goBack();

      expect(playingId()).toBe('aaaaaaaaaaa');
      expect(upcomingIds()).toEqual(['bbbbbbbbbbb', 'ccccccccccc']);
      expect(player.nowPlaying?.hasPrevious).toBe(false);
    });

    it('does not count the only song of a queue loop as played before itself', async () => {
      await playAll('aaaaaaaaaaa');
      player.setLoop('queue');
      await finish();

      expect(playingId()).toBe('aaaaaaaaaaa');
      expect(player.nowPlaying?.hasPrevious).toBe(false);
    });

    it('resumes playback when going back from a paused song', async () => {
      await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb');
      await finish();
      player.pause();

      await goBack();

      expect(player.state).toMatchObject({ current: { id: 'aaaaaaaaaaa' }, status: 'playing' });
    });

    it('goes back twice before the first step starts, without repeating a song', async () => {
      await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc');
      await finish();
      await finish();

      expect(player.previous()).toBe(true);
      expect(player.previous()).toBe(true);
      await flush();

      expect(playingId()).toBe('aaaaaaaaaaa');
      expect(upcomingIds()).toEqual(['bbbbbbbbbbb', 'ccccccccccc']);
    });

    it(`remembers the last ${HISTORY_LENGTH} songs`, async () => {
      const ids = Array.from({ length: HISTORY_LENGTH + 2 }, (_, index) =>
        String(index).padStart(11, 'x'),
      );
      await playAll(...ids);
      for (let ended = 0; ended < HISTORY_LENGTH + 1; ended++) await finish();
      expect(playingId()).toBe(ids.at(-1));

      for (let step = 0; step < HISTORY_LENGTH; step++) await goBack();

      expect(playingId()).toBe(ids[1]);
      expect(() => player.previous()).toThrow(NoPreviousTrackError);
    });

    it('forgets songs that failed', async () => {
      await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb');
      session().current?.fail(new Error('stream broke'));
      await flush();

      expect(playingId()).toBe('bbbbbbbbbbb');
      expect(player.nowPlaying?.hasPrevious).toBe(false);
    });

    it('forgets a song its requester withdrew', async () => {
      const first = await requestTrack('aaaaaaaaaaa');
      await requestTrack('bbbbbbbbbbb');
      player.setLoop('queue');
      await finish();
      expect(player.nowPlaying?.hasPrevious).toBe(true);

      player.withdraw(first, 'user');

      expect(upcomingIds()).toEqual([]);
      expect(player.nowPlaying?.hasPrevious).toBe(false);
    });

    it('forgets a song swapped for another', async () => {
      const first = await requestTrack('aaaaaaaaaaa');
      await requestTrack('bbbbbbbbbbb');
      player.setLoop('queue');
      await finish();

      await swapFor(first);

      expect(upcomingIds()).toEqual(['zzzzzzzzzzz']);
      expect(player.nowPlaying?.hasPrevious).toBe(false);
    });

    it('starts over once playback ended', async () => {
      await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb');
      await finish();
      player.stop();
      await flush();

      await playAll('ccccccccccc', 'ddddddddddd');

      expect(player.nowPlaying?.hasPrevious).toBe(false);
      expect(() => player.previous()).toThrow(NoPreviousTrackError);
    });

    describe('preloading', () => {
      beforeEach(() => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      });

      afterEach(() => {
        vi.useRealTimers();
      });

      it('preloads the song it goes back to, even in a track loop', async () => {
        await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb');
        await finish();
        player.setLoop('track');
        reachPreloadWindow();
        expect(session().preloaded).toBe(sourceOf(1));

        expect(player.previous()).toBe(true);
        expect(session().preloaded).toBe(sourceOf(0));

        await flush();
        expect(session().current?.source).toBe(sourceOf(0));
        expect(session().preloads.at(-1)?.signal.aborted).toBe(false);
      });
    });
  });

  describe('seek', () => {
    it('plays the current track again from the position, as the same play', async () => {
      const observer = new RecordingObserver();
      player = new GuildPlayer({
        guildId: 'guild-1',
        logger,
        observers: [observer],
        onIdle,
        resolver,
        suggester: resolver,
        voice,
      });
      await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb');
      observer.events.length = 0;

      expect(player.seek(61_500)).toBe(true);
      await flush();

      expect(startsOf()).toEqual([0, 61_500]);
      expect(session().playbacks.map(({ source }) => source)).toEqual([sourceOf(0), sourceOf(0)]);
      expect(session().playbacks[0]?.signal.aborted).toBe(true);
      expect(playingId()).toBe('aaaaaaaaaaa');
      expect(upcomingIds()).toEqual(['bbbbbbbbbbb']);
      expect(observer.events).toEqual(['changed']);
    });

    it('puts the track back in the queue and the history once, when it ends', async () => {
      await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb');
      player.setLoop('queue');
      player.seek(1000);
      await flush();
      player.seek(2000);
      await flush();

      expect(player.nowPlaying?.hasPrevious).toBe(false);
      await finish();

      expect(playingId()).toBe('bbbbbbbbbbb');
      expect(upcomingIds()).toEqual(['aaaaaaaaaaa']);
      player.setLoop('off');
      await goBack();
      expect(playingId()).toBe('aaaaaaaaaaa');
      expect(() => player.previous()).toThrow(NoPreviousTrackError);
    });

    it('plays from the start again', async () => {
      await playAll('aaaaaaaaaaa');

      expect(player.seek(0)).toBe(true);
      await flush();

      expect(startsOf()).toEqual([0, 0]);
    });

    it('resumes a paused track', async () => {
      await playAll('aaaaaaaaaaa');
      player.pause();

      player.seek(30_000);
      await flush();

      expect(player.state.status).toBe('playing');
      expect(player.nowPlaying?.paused).toBe(false);
      expect(session().paused).toBe(false);
    });

    it.each([213_000, 500_000, -1, 1.5, NaN])(
      'refuses position %d of a 3:33 track and keeps playing',
      async (positionMs) => {
        await playAll('aaaaaaaaaaa');

        expect(() => player.seek(positionMs)).toThrow(new SeekPositionError(213_000));
        await flush();

        expect(startsOf()).toEqual([0]);
        expect(session().current?.signal.aborted).toBe(false);
      },
    );

    it('refuses a live stream', async () => {
      await requestTrack('aaaaaaaaaaa', 0);

      expect(() => player.seek(1000)).toThrow(SeekUnavailableError);
    });

    it('does nothing while idle or between tracks', async () => {
      expect(player.seek(1000)).toBe(false);

      const { second } = await drainWhileResolving();

      expect(player.state.status).toBe('waiting');
      expect(player.seek(1000)).toBe(false);
      resolver.calls[1]?.deferred.resolve(resolver.calls[1].result);
      await second;
    });

    describe('while the track is still stopping', () => {
      beforeEach(() => {
        voice.settleOnAbort = false;
      });

      it('plays from the last position asked', async () => {
        await playAll('aaaaaaaaaaa');
        player.seek(10_000);
        player.seek(20_000);

        await stopPlayback(0);

        expect(startsOf()).toEqual([0, 20_000]);
      });

      it('skips instead when asked to skip', async () => {
        await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb');
        player.seek(10_000);
        expect(player.skip()).toBe(true);

        await stopPlayback(0);

        expect(playingId()).toBe('bbbbbbbbbbb');
        expect(session().current?.source).toBe(sourceOf(1));
        expect(startsOf()).toEqual([0, 0]);
      });

      it('goes back instead when asked to go back', async () => {
        await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb');
        await stopPlayback(0);
        player.seek(10_000);

        await goBack();
        await stopPlayback(1);

        expect(playingId()).toBe('aaaaaaaaaaa');
        expect(upcomingIds()).toEqual(['bbbbbbbbbbb']);
        expect(startsOf()).toEqual([0, 0, 0]);
      });

      it('stops instead when stopped', async () => {
        await playAll('aaaaaaaaaaa');
        player.seek(10_000);
        player.stop();

        await stopPlayback(0);

        expect(player.state.status).toBe('idle');
        expect(startsOf()).toEqual([0]);
      });
    });

    it('skips the track when it fails to play from the position', async () => {
      await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb');
      player.seek(10_000);
      await flush();

      session().current?.fail(new Error('stream refused'));
      await flush();

      expect(playingId()).toBe('bbbbbbbbbbb');
      expect(logger.contextOf('error', 'track playback failed')).toEqual({
        err: new Error('stream refused'),
        failure: 'playback',
        trackId: 'aaaaaaaaaaa',
      });
      expect(upcomingIds()).toEqual([]);
    });

    describe('preloading', () => {
      beforeEach(() => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      });

      afterEach(() => {
        vi.useRealTimers();
      });

      it('releases the next track sought away from the end, and preloads it again later', async () => {
        await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb');
        reachPreloadWindow();
        expect(session().preloaded).toBe(sourceOf(1));

        player.seek(10_000);
        session().elapsedMs = 10_000;
        await flush();

        expect(session().preloads[0]?.signal.aborted).toBe(true);
        expect(session().preloaded).toBeUndefined();
        session().elapsedMs = PRELOAD_DUE_MS;
        vi.advanceTimersByTime(PRELOAD_DUE_MS - 10_000);
        expect(session().preloaded).toBe(sourceOf(1));
      });

      it('preloads the next track at once when sought into the last seconds', async () => {
        await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb');

        player.seek(PRELOAD_DUE_MS + 1000);
        session().elapsedMs = PRELOAD_DUE_MS + 1000;
        await flush();

        expect(session().preloaded).toBe(sourceOf(1));
      });

      it('lets a looped track start from its preload only from the start', async () => {
        await playAll('aaaaaaaaaaa');
        player.setLoop('track');
        reachPreloadWindow();
        expect(session().preloaded).toBe(sourceOf(0));

        player.seek(5000);
        session().elapsedMs = 5000;
        await flush();

        expect(session().preloads[0]?.signal.aborted).toBe(true);
        expect(startsOf()).toEqual([0, 5000]);
      });
    });
  });

  describe('preloading', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('preloads the next track once the current one is about to end', async () => {
      await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb');
      vi.advanceTimersByTime(PRELOAD_DUE_MS - 1);
      expect(session().preloads).toEqual([]);

      session().elapsedMs = PRELOAD_DUE_MS;
      vi.advanceTimersByTime(1);
      expect(session().preloaded).toBe(sourceOf(1));

      session().current?.finish();
      await flush();
      expect(session().current?.source).toBe(sourceOf(1));
      expect(session().preloads[0]?.signal.aborted).toBe(false);
    });

    it('follows the playback position, so a pause delays it', async () => {
      await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb');
      session().elapsedMs = 60_000;
      vi.advanceTimersByTime(PRELOAD_DUE_MS);
      expect(session().preloads).toEqual([]);

      session().elapsedMs = PRELOAD_DUE_MS;
      vi.advanceTimersByTime(PRELOAD_DUE_MS - 60_000);
      expect(session().preloaded).toBe(sourceOf(1));
    });

    it('preloads a track queued once the window is open', async () => {
      await playAll('aaaaaaaaaaa');
      reachPreloadWindow();
      expect(session().preloads).toEqual([]);

      await player.play(request('bbbbbbbbbbb'));

      expect(session().preloaded).toBe(sourceOf(1));
    });

    it('switches the preload when the queue changes', async () => {
      await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc');
      reachPreloadWindow();

      player.move(2, 1);
      expect(session().preloads[0]?.signal.aborted).toBe(true);
      expect(session().preloaded).toBe(sourceOf(2));

      player.clear();
      expect(session().preloaded).toBeUndefined();
    });

    it('hands a track skipped to over to its playback', async () => {
      await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc');
      reachPreloadWindow();

      player.skipTo(2);
      await flush();

      expect(session().current?.source).toBe(sourceOf(2));
      expect(session().preloads.map(({ signal }) => signal.aborted)).toEqual([true, false]);
    });

    it('releases the preload when playback stops', async () => {
      await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb');
      reachPreloadWindow();

      player.stop();

      expect(session().preloads[0]?.signal.aborted).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('does not preload after a track of unknown length', async () => {
      resolver.durationMs = 0;
      await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb');

      expect(vi.getTimerCount()).toBe(0);
      expect(session().preloads).toEqual([]);
    });
  });

  describe('empty voice channel', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('leaves once the channel has had no listeners for the timeout', async () => {
      await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb');

      player.updateListeners('voice-1', 0);
      vi.advanceTimersByTime(EMPTY_CHANNEL_TIMEOUT_MS - 1);
      expect(playingId()).toBe('aaaaaaaaaaa');

      vi.advanceTimersByTime(1);
      expect(player.state.status).toBe('idle');
      expect(player.upcoming).toEqual([]);
      expect(session().destroyed).toBe(true);
      expect(onIdle).toHaveBeenCalledOnce();
      expect(logger.contextOf('info', 'leaving empty voice channel')).toMatchObject({
        channelId: 'voice-1',
      });
    });

    it('stays when a listener returns before the timeout', async () => {
      await playAll('aaaaaaaaaaa');
      const timers = vi.getTimerCount();

      player.updateListeners('voice-1', 0);
      vi.advanceTimersByTime(EMPTY_CHANNEL_TIMEOUT_MS - 1);
      player.updateListeners('voice-1', 1);
      vi.advanceTimersByTime(EMPTY_CHANNEL_TIMEOUT_MS);

      expect(playingId()).toBe('aaaaaaaaaaa');
      expect(vi.getTimerCount()).toBe(timers);
    });

    it('counts the timeout from when the channel first emptied', async () => {
      await playAll('aaaaaaaaaaa');

      player.updateListeners('voice-1', 0);
      vi.advanceTimersByTime(EMPTY_CHANNEL_TIMEOUT_MS / 2);
      player.updateListeners('voice-1', 0);
      vi.advanceTimersByTime(EMPTY_CHANNEL_TIMEOUT_MS / 2);

      expect(player.state.status).toBe('idle');
    });

    it('ignores counts for other channels and while idle', async () => {
      player.updateListeners('voice-1', 0);
      expect(vi.getTimerCount()).toBe(0);

      await playAll('aaaaaaaaaaa');
      const timers = vi.getTimerCount();
      player.updateListeners('voice-2', 0);

      expect(vi.getTimerCount()).toBe(timers);
    });

    it('follows the channel the bot was moved to', async () => {
      await playAll('aaaaaaaaaaa');
      const timers = vi.getTimerCount();
      player.updateListeners('voice-1', 0);

      session().channelId = 'voice-2';
      player.updateListeners('voice-2', 2);

      expect(vi.getTimerCount()).toBe(timers);
    });

    it('leaves an empty channel it is still joining', async () => {
      voice.manual = true;
      const pending = player.play(request('aaaaaaaaaaa'));
      await flush();

      player.updateListeners('voice-1', 0);
      vi.advanceTimersByTime(EMPTY_CHANNEL_TIMEOUT_MS);

      await expect(pending).rejects.toThrow(PlaybackCancelledError);
      expect(player.state.status).toBe('idle');
    });

    it('cancels the timeout when playback ends on its own', async () => {
      await playAll('aaaaaaaaaaa');
      player.updateListeners('voice-1', 0);

      session().current?.finish();
      await flush();
      expect(vi.getTimerCount()).toBe(0);

      await playAll('bbbbbbbbbbb');
      vi.advanceTimersByTime(EMPTY_CHANNEL_TIMEOUT_MS);
      expect(playingId()).toBe('bbbbbbbbbbb');
    });

    it('cancels the timeout when stopped', async () => {
      await playAll('aaaaaaaaaaa');
      player.updateListeners('voice-1', 0);

      player.stop();

      expect(vi.getTimerCount()).toBe(0);
    });

    it('cancels the timeout when the voice connection is lost', async () => {
      await playAll('aaaaaaaaaaa');
      player.updateListeners('voice-1', 0);

      voice.calls[0]?.options.onLost(new Error('disconnected'));

      expect(vi.getTimerCount()).toBe(0);
    });

    it('cancels the timeout when joining fails', async () => {
      voice.manual = true;
      const pending = player.play(request('aaaaaaaaaaa'));
      await flush();
      player.updateListeners('voice-1', 0);

      voice.calls[0]?.deferred.reject(new VoiceConnectionError('timed out'));

      await expect(pending).rejects.toThrow(VoiceConnectionError);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('cancels the timeout when disposed', async () => {
      await playAll('aaaaaaaaaaa');
      player.updateListeners('voice-1', 0);

      player.dispose();

      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe('stop and cancellation', () => {
    it('stops playback, clears the queue and disconnects', async () => {
      await player.play(request('aaaaaaaaaaa'));
      await player.play(request('bbbbbbbbbbb'));
      await flush();
      const playback = session().current;

      expect(player.stop()).toBe(true);

      expect(player.state.status).toBe('idle');
      expect(player.upcoming).toEqual([]);
      expect(playback?.signal.aborted).toBe(true);
      expect(session().destroyCount).toBe(1);
      expect(onIdle).toHaveBeenCalledOnce();
    });

    it('cancels a request that is still resolving, without joining', async () => {
      resolver.manual = true;
      const pending = player.play(request('aaaaaaaaaaa'));
      await flush();

      expect(player.stop()).toBe(true);

      await expect(pending).rejects.toThrow(PlaybackCancelledError);
      expect(resolver.calls[0]?.signal.aborted).toBe(true);
      expect(voice.calls).toHaveLength(0);
      expect(player.state.status).toBe('idle');
      expect(player.channelId).toBeUndefined();
    });

    it('cancels requests waiting behind a slow one', async () => {
      resolver.manual = true;
      const first = player.play(request('aaaaaaaaaaa'));
      const second = player.play(request('bbbbbbbbbbb'));
      await flush();

      player.stop();

      await expect(first).rejects.toThrow(PlaybackCancelledError);
      await expect(second).rejects.toThrow(PlaybackCancelledError);
      expect(resolver.calls.every(({ signal }) => signal.aborted)).toBe(true);
    });

    it('rejects other controls but stops while waiting for a request', async () => {
      const { second } = await drainWhileResolving();

      expect(player.pause()).toBe(false);
      expect(player.resume()).toBe(false);
      expect(player.skip()).toBe(false);
      expect(player.stop()).toBe(true);

      await expect(second).rejects.toThrow(PlaybackCancelledError);
      expect(player.state.status).toBe('idle');
      expect(session().destroyCount).toBe(1);
    });

    it('cancels a voice connection in progress', async () => {
      voice.manual = true;
      const pending = player.play(request('aaaaaaaaaaa'));
      await flush();

      expect(player.stop()).toBe(true);

      await expect(pending).rejects.toThrow(PlaybackCancelledError);
      expect(voice.calls[0]?.options.signal.aborted).toBe(true);
      expect(player.state.status).toBe('idle');
    });

    it('destroys a connection that completes after stop', async () => {
      voice.manual = true;
      const pending = player.play(request('aaaaaaaaaaa'));
      await flush();
      const call = voice.calls[0];

      call?.deferred.resolve(call.session);
      player.stop();

      await expect(pending).rejects.toThrow(PlaybackCancelledError);
      expect(call?.session.destroyed).toBe(true);
      expect(player.state.status).toBe('idle');
    });

    it('never lets a stale playback loop touch a restarted player', async () => {
      await player.play(request('aaaaaaaaaaa'));
      await flush();
      const oldSession = session();

      player.stop();
      await player.play(request('bbbbbbbbbbb'));
      await player.play(request('ccccccccccc'));
      await flush();

      expect(oldSession.playbacks).toHaveLength(1);
      expect(voice.calls).toHaveLength(2);
      expect(playingId()).toBe('bbbbbbbbbbb');
      expect(player.upcoming.map(({ id }) => id)).toEqual(['ccccccccccc']);
      expect(logger.at('error')).toEqual([]);
    });

    it('ignores a cancelled playback that settles after a restart', async () => {
      voice.settleOnAbort = false;
      await player.play(request('aaaaaaaaaaa'));
      await flush();
      const stale = session().current;

      player.stop();
      await player.play(request('bbbbbbbbbbb'));
      await player.play(request('ccccccccccc'));
      await flush();
      stale?.finish();
      await flush();

      expect(playingId()).toBe('bbbbbbbbbbb');
      expect(player.upcoming.map(({ id }) => id)).toEqual(['ccccccccccc']);
      expect(session().destroyed).toBe(false);
      expect(logger.at('error')).toEqual([]);
    });
  });

  describe('failures', () => {
    it('refuses a request the resolver rejects at once without joining', async () => {
      resolver.refuseWith = new InvalidTrackUrlError();

      await expect(player.play(request('aaaaaaaaaaa'))).rejects.toThrow(InvalidTrackUrlError);
      expect(voice.calls).toHaveLength(0);
      expect(player.isIdle).toBe(true);
      expect(onIdle).toHaveBeenCalledOnce();
    });

    it('propagates resolution errors without joining', async () => {
      resolver.failWith = new TrackUnavailableError('not-found');

      await expect(player.play(request('aaaaaaaaaaa'))).rejects.toThrow(TrackUnavailableError);
      expect(voice.calls).toHaveLength(0);
      expect(player.isIdle).toBe(true);
      expect(onIdle).toHaveBeenCalledOnce();
    });

    it('fails every request waiting on a failed join without joining again', async () => {
      voice.manual = true;
      const first = player.play(request('aaaaaaaaaaa'));
      const second = player.play(request('bbbbbbbbbbb'));
      await flush();

      voice.calls[0]?.deferred.reject(new VoiceConnectionError('timed out'));

      await expect(first).rejects.toThrow(VoiceConnectionError);
      await expect(second).rejects.toThrow(VoiceConnectionError);
      expect(voice.calls).toHaveLength(1);
      expect(player.isIdle).toBe(true);
    });

    it('propagates voice connection errors and enqueues nothing', async () => {
      voice.failWith = new VoiceConnectionError('timed out');

      await expect(player.play(request('aaaaaaaaaaa'))).rejects.toThrow(VoiceConnectionError);
      expect(player.state.status).toBe('idle');
      expect(player.upcoming).toEqual([]);

      voice.failWith = undefined;
      await expect(player.play(request('bbbbbbbbbbb'))).resolves.toMatchObject({
        status: 'playing',
      });
    });

    it('tears down when the voice connection is lost', async () => {
      await player.play(request('aaaaaaaaaaa'));
      await player.play(request('bbbbbbbbbbb'));
      await flush();

      voice.calls[0]?.options.onLost(new Error('disconnected'));

      expect(player.state.status).toBe('idle');
      expect(player.upcoming).toEqual([]);
      expect(session().destroyed).toBe(true);
      expect(logger.at('warn')).toMatchObject([{ message: 'voice connection lost' }]);
    });

    it('ignores a connection loss reported after stop', async () => {
      await player.play(request('aaaaaaaaaaa'));
      await flush();
      const onLost = voice.calls[0]?.options.onLost;
      player.stop();
      await player.play(request('bbbbbbbbbbb'));

      onLost?.(new Error('late disconnect'));

      expect(playingId()).toBe('bbbbbbbbbbb');
      expect(logger.at('warn')).toEqual([]);
    });
  });

  describe('timing', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['performance'] });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('logs how long the lookup and the join took', async () => {
      resolver.manual = true;
      voice.manual = true;
      const play = player.play(request('aaaaaaaaaaa'));
      await flush();

      vi.advanceTimersByTime(500);
      const call = resolver.calls[0];
      call?.deferred.resolve(call.result);
      await flush();
      vi.advanceTimersByTime(300);
      voice.calls[0]?.deferred.resolve(session());
      await play;

      expect(logger.contextOf('info', 'voice channel joined')).toEqual({
        channelId: 'voice-1',
        joinMs: 300,
      });
      expect(logger.contextOf('info', 'track resolved')).toEqual({
        lookupMs: 500,
        trackId: 'aaaaaaaaaaa',
      });
    });
  });

  describe('requests', () => {
    const uuid = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;

    it('names each request and passes the alternatives of a search on', async () => {
      const alternatives = [
        { artist: 'Rick Astley', durationMs: 1000, title: 'Other', url: trackUrl('zzzzzzzzzzz') },
      ];
      resolver.alternatives = alternatives;
      const first = await player.play(request('aaaaaaaaaaa'));
      resolver.alternatives = undefined;
      const second = await player.play(request('bbbbbbbbbbb'));

      expect(first).toMatchObject({ alternatives, status: 'playing' });
      expect(second).toMatchObject({ alternatives: [], status: 'queued' });
      expect(first.requestId).toMatch(uuid);
      expect(second.requestId).toMatch(uuid);
      expect(second.requestId).not.toBe(first.requestId);
    });

    describe('start estimate', () => {
      it('adds what remains of the current track to the tracks ahead', async () => {
        await requestTrack('aaaaaaaaaaa');
        session().elapsedMs = 13_000;
        resolver.durationMs = 60_000;

        const second = await player.play(request('bbbbbbbbbbb'));
        const third = await player.play(request('ccccccccccc'));
        const next = await player.play({ ...request('ddddddddddd'), next: true });

        expect(second).toMatchObject({ position: 1, startsInMs: 200_000 });
        expect(third).toMatchObject({ position: 2, startsInMs: 260_000 });
        expect(next).toMatchObject({ position: 1, startsInMs: 200_000 });
      });

      it('counts nothing left of a track played past its length', async () => {
        await requestTrack('aaaaaaaaaaa');
        session().elapsedMs = 300_000;

        expect(await player.play(request('bbbbbbbbbbb'))).toMatchObject({ startsInMs: 0 });
      });

      it('gives none behind a live stream', async () => {
        await requestTrack('aaaaaaaaaaa', 0);
        expect(await player.play(request('bbbbbbbbbbb'))).toMatchObject({ startsInMs: undefined });

        session().current?.finish();
        await flush();
        resolver.durationMs = 0;
        await player.play(request('ccccccccccc'));
        resolver.durationMs = undefined;
        expect(await player.play(request('ddddddddddd'))).toMatchObject({
          startsInMs: undefined,
        });
        expect(await player.play({ ...request('eeeeeeeeeee'), next: true })).toMatchObject({
          startsInMs: 213_000,
        });
      });

      it('gives none while paused', async () => {
        await requestTrack('aaaaaaaaaaa');
        player.pause();
        expect(await player.play(request('bbbbbbbbbbb'))).toMatchObject({ startsInMs: undefined });

        player.resume();
        expect(await player.play(request('ccccccccccc'))).toMatchObject({ startsInMs: 426_000 });
      });

      it('gives none while the current track loops, but counts a queue loop', async () => {
        await requestTrack('aaaaaaaaaaa');
        player.setLoop('track');
        expect(await player.play(request('bbbbbbbbbbb'))).toMatchObject({ startsInMs: undefined });

        player.setLoop('queue');
        expect(await player.play(request('ccccccccccc'))).toMatchObject({ startsInMs: 426_000 });
      });
    });

    describe('withdraw', () => {
      it('removes a queued request for its requester', async () => {
        await requestTrack('aaaaaaaaaaa');
        const second = await requestTrack('bbbbbbbbbbb');
        await requestTrack('ccccccccccc');

        expect(player.withdraw(second, 'user')).toEqual({
          playing: false,
          track: expect.objectContaining({ id: 'bbbbbbbbbbb' }) as unknown,
        });
        expect(upcomingIds()).toEqual(['ccccccccccc']);
        expect(() => player.withdraw(second, 'user')).toThrow(RequestNotFoundError);
      });

      it('refuses anyone else and unknown requests, changing nothing', async () => {
        const first = await requestTrack('aaaaaaaaaaa');
        const second = await requestTrack('bbbbbbbbbbb');

        expect(() => player.withdraw(second, 'someone')).toThrow(NotRequesterError);
        expect(() => player.withdraw(first, 'someone')).toThrow(NotRequesterError);
        expect(() => player.withdraw('unknown', 'user')).toThrow(RequestNotFoundError);
        expect(playingId()).toBe('aaaaaaaaaaa');
        expect(upcomingIds()).toEqual(['bbbbbbbbbbb']);
      });

      it('skips a playing request without looping it back', async () => {
        const first = await requestTrack('aaaaaaaaaaa');
        await requestTrack('bbbbbbbbbbb');
        player.setLoop('queue');

        expect(player.withdraw(first, 'user')).toMatchObject({
          playing: true,
          track: { id: 'aaaaaaaaaaa' },
        });
        expect(() => player.withdraw(first, 'user')).toThrow(RequestNotFoundError);
        await flush();

        expect(playingId()).toBe('bbbbbbbbbbb');
        expect(upcomingIds()).toEqual([]);
        session().current?.finish();
        await flush();
        expect(playingId()).toBe('bbbbbbbbbbb');
      });

      it('plays the next track after a request withdrawn during a track loop', async () => {
        const first = await requestTrack('aaaaaaaaaaa');
        await requestTrack('bbbbbbbbbbb');
        player.setLoop('track');

        player.withdraw(first, 'user');
        await flush();

        expect(playingId()).toBe('bbbbbbbbbbb');
        expect(upcomingIds()).toEqual([]);
      });

      it('finds a request the queue loop put back', async () => {
        const first = await requestTrack('aaaaaaaaaaa');
        await requestTrack('bbbbbbbbbbb');
        player.setLoop('queue');
        session().current?.finish();
        await flush();

        expect(player.withdraw(first, 'user')).toMatchObject({ playing: false });
        expect(upcomingIds()).toEqual([]);
      });

      it('finds nothing once the request has finished', async () => {
        const first = await requestTrack('aaaaaaaaaaa');
        await requestTrack('bbbbbbbbbbb');
        session().current?.finish();
        await flush();

        expect(() => player.withdraw(first, 'user')).toThrow(RequestNotFoundError);
      });
    });

    describe('swap', () => {
      it('replaces a queued request in its place, keeping its ID and requester', async () => {
        await requestTrack('aaaaaaaaaaa');
        const second = await requestTrack('bbbbbbbbbbb');
        await requestTrack('ccccccccccc');

        const result = await swapFor(second);

        expect(result).toEqual({
          position: 1,
          previous: expect.objectContaining({ id: 'bbbbbbbbbbb' }) as unknown,
          startsInMs: 213_000,
          status: 'queued',
          track: expect.objectContaining({ id: 'zzzzzzzzzzz', requestedBy: 'user' }) as unknown,
        });
        expect(resolver.calls.at(-1)?.request).toEqual({
          query: trackUrl('zzzzzzzzzzz'),
          requestedBy: 'user',
        });
        expect(upcomingIds()).toEqual(['zzzzzzzzzzz', 'ccccccccccc']);
        expect(player.withdraw(second, 'user')).toMatchObject({ track: { id: 'zzzzzzzzzzz' } });
      });

      it('plays the replacement at once for a playing request, without looping either back', async () => {
        const first = await requestTrack('aaaaaaaaaaa');
        await requestTrack('bbbbbbbbbbb');
        player.setLoop('queue');

        const result = await swapFor(first);
        await flush();

        expect(result).toMatchObject({
          previous: { id: 'aaaaaaaaaaa' },
          status: 'playing',
          track: { id: 'zzzzzzzzzzz' },
        });
        expect(playingId()).toBe('zzzzzzzzzzz');
        expect(upcomingIds()).toEqual(['bbbbbbbbbbb']);
        expect(player.withdraw(first, 'user')).toMatchObject({ playing: true });
      });

      it('refuses anyone else and unknown requests before looking anything up', async () => {
        await requestTrack('aaaaaaaaaaa');
        const second = await requestTrack('bbbbbbbbbbb');
        const lookups = resolver.calls.length;

        await expect(swapFor(second, 'someone')).rejects.toThrow(NotRequesterError);
        await expect(swapFor('unknown')).rejects.toThrow(RequestNotFoundError);
        expect(resolver.calls).toHaveLength(lookups);
      });

      it('reports a lookup failure and keeps the request', async () => {
        await requestTrack('aaaaaaaaaaa');
        const second = await requestTrack('bbbbbbbbbbb');
        resolver.failWith = new TrackUnavailableError('private');

        await expect(swapFor(second)).rejects.toThrow(TrackUnavailableError);
        expect(upcomingIds()).toEqual(['bbbbbbbbbbb']);
      });

      it('finds nothing once the request was removed during the lookup', async () => {
        await requestTrack('aaaaaaaaaaa');
        const second = await requestTrack('bbbbbbbbbbb');
        resolver.manual = true;
        const swapped = swapFor(second);
        player.remove(1);
        const call = resolver.calls.at(-1);
        call?.deferred.resolve(call.result);

        await expect(swapped).rejects.toThrow(RequestNotFoundError);
        expect(upcomingIds()).toEqual([]);
      });

      it('finds nothing once playback stopped during the lookup', async () => {
        await requestTrack('aaaaaaaaaaa');
        const second = await requestTrack('bbbbbbbbbbb');
        resolver.manual = true;
        const swapped = swapFor(second);
        player.stop();

        await expect(swapped).rejects.toThrow(RequestNotFoundError);
      });

      it('refuses a requester who is no longer a listener when the lookup ends', async () => {
        await requestTrack('aaaaaaaaaaa');
        const second = await requestTrack('bbbbbbbbbbb');
        resolver.manual = true;
        const swapped = swapFor(second);
        session().channelId = 'voice-2';
        const call = resolver.calls.at(-1);
        call?.deferred.resolve(call.result);

        await expect(swapped).rejects.toThrow(NotListeningError);
        expect(upcomingIds()).toEqual(['bbbbbbbbbbb']);
      });
    });

    describe('with the preload window open', () => {
      beforeEach(() => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      });

      afterEach(() => {
        vi.useRealTimers();
      });

      it('preloads what plays after a withdrawn or swapped request', async () => {
        const first = await requestTrack('aaaaaaaaaaa');
        const second = await requestTrack('bbbbbbbbbbb');
        await requestTrack('ccccccccccc');
        reachPreloadWindow();
        expect(session().preloaded).toBe(sourceOf(1));

        await swapFor(second);
        expect(session().preloaded).toBe(sourceOf(3));

        player.setLoop('track');
        player.withdraw(first, 'user');
        expect(session().preloaded).toBe(sourceOf(3));
      });
    });
  });

  describe('autoplay', () => {
    it('cannot be turned on while nothing plays', () => {
      expect(player.setAutoplay(true, 'fan')).toBe(false);
    });

    it('leaves once the queue ends while it is off', async () => {
      suggest('sssssssssss');
      await playAll('aaaaaaaaaaa');
      await finish();

      expect(resolver.suggested).toEqual([]);
      expect(player.state.status).toBe('idle');
      expect(onIdle).toHaveBeenCalledOnce();
    });

    it('plays a song like the last one once the queue ends, for who turned it on', async () => {
      suggest('sssssssssss');
      await playAll('aaaaaaaaaaa');

      expect(player.setAutoplay(true, 'fan')).toBe(true);
      expect(player.nowPlaying).toMatchObject({ autoplay: true, autoplayed: false });

      await finish();
      expect(resolver.suggested.map(({ id }) => id)).toEqual(['aaaaaaaaaaa']);
      expect(playingId()).toBe('sssssssssss');
      expect(player.nowPlaying).toMatchObject({
        autoplay: true,
        autoplayed: true,
        track: { requestedBy: 'fan' },
      });
      expect(voice.calls).toHaveLength(1);
      expect(session().destroyed).toBe(false);
      expect(logger.contextOf('info', 'autoplay picked')).toMatchObject({
        seedId: 'aaaaaaaaaaa',
        trackId: 'sssssssssss',
      });
    });

    it('keeps going with a song like each one it played', async () => {
      suggest('sssssssssss', 'ttttttttttt');
      await playAll('aaaaaaaaaaa');
      player.setAutoplay(true, 'fan');

      await finish();
      await finish();
      expect(resolver.suggested.map(({ id }) => id)).toEqual(['aaaaaaaaaaa', 'sssssssssss']);
      expect(playingId()).toBe('ttttttttttt');
    });

    it('passes over live streams and songs that played or are playing', async () => {
      resolver.suggestions = [
        alternative('aaaaaaaaaaa'),
        alternative('bbbbbbbbbbb'),
        { ...alternative('lllllllllll'), durationMs: 0 },
        alternative('sssssssssss'),
      ];
      await playAll('bbbbbbbbbbb', 'aaaaaaaaaaa');
      await finish();
      player.setAutoplay(true, 'fan');

      await finish();
      expect(playingId()).toBe('sssssssssss');
    });

    it('ends playback when YouTube suggests nothing new', async () => {
      suggest('aaaaaaaaaaa');
      await playAll('aaaaaaaaaaa');
      player.setAutoplay(true, 'fan');

      await finish();
      expect(player.state.status).toBe('idle');
      expect(session().destroyCount).toBe(1);
      expect(onIdle).toHaveBeenCalledOnce();
      expect(logger.contextOf('info', 'autoplay found nothing')).toMatchObject({
        suggestions: 1,
        trackId: 'aaaaaaaaaaa',
      });
    });

    it('ends playback when the suggestions fail, asking once', async () => {
      resolver.suggestFailWith = new Error('radio unavailable');
      await playAll('aaaaaaaaaaa');
      player.setAutoplay(true, 'fan');

      await finish();
      expect(resolver.suggested).toHaveLength(1);
      expect(player.state.status).toBe('idle');
      expect(logger.contextOf('warn', 'autoplay failed')).toMatchObject({
        trackId: 'aaaaaaaaaaa',
      });
    });

    it('ends playback when its pick cannot be looked up', async () => {
      suggest('sssssssssss');
      resolver.unavailable = new Set(['sssssssssss']);
      await playAll('aaaaaaaaaaa');
      player.setAutoplay(true, 'fan');

      await finish();
      expect(player.state.status).toBe('idle');
      expect(logger.contextOf('warn', 'autoplay failed')).toBeDefined();
    });

    it('ends playback when its pick fails to play, without picking again', async () => {
      suggest('sssssssssss', 'ttttttttttt');
      await playAll('aaaaaaaaaaa');
      player.setAutoplay(true, 'fan');
      await finish();

      session().current?.fail(new Error('stream failed'));
      await flush();
      expect(resolver.suggested).toHaveLength(1);
      expect(player.state.status).toBe('idle');
    });

    it('waits in the channel for its pick after a skip', async () => {
      suggest('sssssssssss');
      await playAll('aaaaaaaaaaa');
      player.setAutoplay(true, 'fan');
      resolver.manual = true;

      player.skip();
      await flush();
      expect(player.state.status).toBe('waiting');
      expect(player.isIdle).toBe(false);
      expect(session().destroyed).toBe(false);

      const call = resolver.calls[1];
      call?.deferred.resolve(call.result);
      await flush();
      expect(playingId()).toBe('sssssssssss');
    });

    it('picks once a request it waited for failed', async () => {
      suggest('sssssssssss');
      await playAll('aaaaaaaaaaa');
      player.setAutoplay(true, 'fan');
      resolver.manual = true;
      const failing = player.play(request('bbbbbbbbbbb'));
      await flush();
      await finish();
      expect(resolver.suggested).toEqual([]);

      resolver.calls[1]?.deferred.reject(new TrackUnavailableError('not-found'));
      await expect(failing).rejects.toThrow(TrackUnavailableError);
      await flush();
      const pick = resolver.calls[2];
      expect(pick?.request.query).toBe(trackUrl('sssssssssss'));
      pick?.deferred.resolve(pick.result);
      await flush();
      expect(playingId()).toBe('sssssssssss');
    });

    it('stops looking when playback stops', async () => {
      suggest('sssssssssss');
      await playAll('aaaaaaaaaaa');
      player.setAutoplay(true, 'fan');
      resolver.manual = true;
      player.skip();
      await flush();

      expect(player.stop()).toBe(true);
      await flush();
      expect(resolver.calls[1]?.signal.aborted).toBe(true);
      expect(player.state.status).toBe('idle');
      expect(onIdle).toHaveBeenCalledOnce();
      expect(logger.contextOf('warn', 'autoplay failed')).toBeUndefined();
    });

    it('is off again once playback ends', async () => {
      await playAll('aaaaaaaaaaa');
      player.setAutoplay(true, 'fan');
      player.stop();

      await playAll('bbbbbbbbbbb');
      expect(player.nowPlaying?.autoplay).toBe(false);
    });

    it('keeps a pick that already played when going back past it', async () => {
      suggest('sssssssssss');
      await playAll('aaaaaaaaaaa');
      player.setAutoplay(true, 'fan');
      await finish();
      await goBack();

      await playAll('bbbbbbbbbbb');

      expect(playingId()).toBe('aaaaaaaaaaa');
      expect(upcomingIds()).toEqual(['sssssssssss', 'bbbbbbbbbbb']);
    });

    describe('near the end of a song', () => {
      beforeEach(() => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      });

      afterEach(() => {
        vi.useRealTimers();
      });

      it('queues its pick ahead and preloads it', async () => {
        const observer = new RecordingObserver();
        player = new GuildPlayer({
          guildId: 'guild-1',
          logger,
          observers: [observer],
          resolver,
          suggester: resolver,
          voice,
        });
        suggest('sssssssssss');
        await playAll('aaaaaaaaaaa');
        player.setAutoplay(true, 'fan');
        expect(resolver.suggested).toEqual([]);

        reachPreloadWindow();
        await flush();
        expect(upcomingIds()).toEqual(['sssssssssss']);
        expect(session().preloaded).toBe(sourceOf(1));
        expect(observer.events.at(-1)).toBe('changed');

        await finish();
        expect(playingId()).toBe('sssssssssss');
        expect(resolver.suggested).toHaveLength(1);
      });

      it('picks at once when turned on in the last seconds', async () => {
        suggest('sssssssssss');
        await playAll('aaaaaaaaaaa');
        reachPreloadWindow();

        player.setAutoplay(true, 'fan');
        await flush();
        expect(upcomingIds()).toEqual(['sssssssssss']);
      });

      it('gives its pick up to a song a member queues, then picks after that song', async () => {
        suggest('sssssssssss', 'ttttttttttt');
        await playAll('aaaaaaaaaaa');
        player.setAutoplay(true, 'fan');
        reachPreloadWindow();
        await flush();

        await player.play(request('bbbbbbbbbbb'));
        expect(upcomingIds()).toEqual(['bbbbbbbbbbb']);
        expect(session().preloaded).toBe(sourceOf(2));

        await finish();
        await finish();
        expect(resolver.suggested.map(({ id }) => id)).toEqual(['aaaaaaaaaaa', 'bbbbbbbbbbb']);
        expect(playingId()).toBe('sssssssssss');
      });

      it('queues no pick behind a song a member queued during the search', async () => {
        suggest('sssssssssss');
        await playAll('aaaaaaaaaaa');
        player.setAutoplay(true, 'fan');
        resolver.manual = true;
        const requested = player.play(request('bbbbbbbbbbb'));
        await flush();
        reachPreloadWindow();
        await flush();

        for (const { deferred, result } of resolver.calls.slice(1)) deferred.resolve(result);
        await requested;
        await flush();

        expect(lookedUp()).toEqual(['aaaaaaaaaaa', 'bbbbbbbbbbb', 'sssssssssss']);
        expect(upcomingIds()).toEqual(['bbbbbbbbbbb']);
      });

      it('takes its pick out of the queue when turned off', async () => {
        suggest('sssssssssss');
        await playAll('aaaaaaaaaaa');
        player.setAutoplay(true, 'fan');
        reachPreloadWindow();
        await flush();

        expect(player.setAutoplay(false, 'other')).toBe(true);
        expect(upcomingIds()).toEqual([]);
        expect(session().preloaded).toBeUndefined();
        expect(player.nowPlaying?.autoplay).toBe(false);

        await finish();
        expect(player.state.status).toBe('idle');
      });

      it('does not pick again for a song whose pick a member removed', async () => {
        suggest('sssssssssss', 'ttttttttttt');
        await playAll('aaaaaaaaaaa');
        player.setAutoplay(true, 'fan');
        reachPreloadWindow();
        await flush();

        player.remove(1);
        await flush();
        await finish();
        expect(resolver.suggested).toHaveLength(1);
        expect(player.state.status).toBe('idle');
      });

      it('does not pick while the queue loops', async () => {
        suggest('sssssssssss');
        await playAll('aaaaaaaaaaa');
        player.setLoop('queue');
        player.setAutoplay(true, 'fan');
        reachPreloadWindow();
        await flush();

        expect(resolver.suggested).toEqual([]);
        expect(session().preloaded).toBe(sourceOf(0));
      });
    });
  });

  describe('replay', () => {
    it('plays the songs again from the first, each looked up as its turn comes', async () => {
      const result = await replay('aaaaaaaaaaa', 'bbbbbbbbbbb');
      await flush();

      expect(result).toMatchObject({ count: 2, track: { id: 'aaaaaaaaaaa', requestedBy: 'fan' } });
      expect(playingId()).toBe('aaaaaaaaaaa');
      expect(upcomingIds()).toEqual(['bbbbbbbbbbb']);
      expect(lookedUp()).toEqual(['aaaaaaaaaaa']);
      expect(player.nowPlaying?.track.requestedBy).toBe('fan');

      await finish();
      expect(lookedUp()).toEqual(['aaaaaaaaaaa', 'bbbbbbbbbbb']);
      expect(playingId()).toBe('bbbbbbbbbbb');
      expect(player.nowPlaying?.track.requestedBy).toBe('fan');
    });

    it('queues no more songs than the queue holds', async () => {
      player = new GuildPlayer({
        guildId: 'guild-1',
        logger,
        maxQueueLength: 2,
        resolver,
        suggester: resolver,
        voice,
      });

      const result = await replay('aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc');
      await flush();

      expect(result.count).toBe(2);
      expect(upcomingIds()).toEqual(['bbbbbbbbbbb']);
    });

    it('is refused while a song plays', async () => {
      await playAll('aaaaaaaaaaa');

      await expect(replay('bbbbbbbbbbb')).rejects.toThrow(AlreadyPlayingError);
      expect(upcomingIds()).toEqual([]);
    });

    it('is refused while another request is on its way', async () => {
      const first = replay('aaaaaaaaaaa');
      const second = replay('bbbbbbbbbbb');

      await expect(second).rejects.toThrow(AlreadyPlayingError);
      await first;
      await flush();
      expect(playingId()).toBe('aaaaaaaaaaa');
      expect(upcomingIds()).toEqual([]);
    });
  });

  describe('radio', () => {
    it('plays a song like the seed that the session did not play, with autoplay on', async () => {
      resolver.suggestions = [
        alternative('aaaaaaaaaaa'),
        alternative('bbbbbbbbbbb'),
        { ...alternative('lllllllllll'), durationMs: 0 },
        alternative('sssssssssss'),
      ];

      const track = await startRadio(['aaaaaaaaaaa']);
      await flush();

      expect(resolver.suggested.map(({ id }) => id)).toEqual(['bbbbbbbbbbb']);
      expect(track).toMatchObject({ id: 'sssssssssss', requestedBy: 'fan' });
      expect(playingId()).toBe('sssssssssss');
      expect(player.nowPlaying).toMatchObject({
        autoplay: true,
        autoplayed: true,
        track: { requestedBy: 'fan' },
      });
    });

    it('keeps picking songs like each one it played', async () => {
      suggest('sssssssssss', 'ttttttttttt');
      await startRadio();
      await flush();

      await finish();
      expect(resolver.suggested.map(({ id }) => id)).toEqual(['bbbbbbbbbbb', 'sssssssssss']);
      expect(playingId()).toBe('ttttttttttt');
    });

    it('joins nothing when YouTube suggests no new song', async () => {
      suggest('aaaaaaaaaaa', 'bbbbbbbbbbb');

      await expect(startRadio(['aaaaaaaaaaa'])).rejects.toThrow(NoSuggestionsError);
      expect(voice.calls).toHaveLength(0);
      expect(player.isIdle).toBe(true);
      expect(onIdle).toHaveBeenCalledOnce();
    });

    it('passes on a failed search for suggestions', async () => {
      const failure = new TrackResolutionError('unavailable');
      resolver.suggestFailWith = failure;

      await expect(startRadio()).rejects.toBe(failure);
      expect(voice.calls).toHaveLength(0);
      expect(player.isIdle).toBe(true);
    });

    it('is refused while a song plays', async () => {
      suggest('sssssssssss');
      await playAll('aaaaaaaaaaa');

      await expect(startRadio()).rejects.toThrow(AlreadyPlayingError);
      expect(resolver.suggested).toEqual([]);
      expect(player.nowPlaying?.autoplay).toBe(false);
    });
  });

  describe('playlists', () => {
    it('queues its videos and plays the first, looking up only that one', async () => {
      const result = await playPlaylist(['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc']);

      expect(result).toMatchObject({
        alternatives: [],
        playlist: { complete: true, count: 3, title: 'Road trip', url: PLAYLIST_URL },
        status: 'playing',
        track: { id: 'aaaaaaaaaaa' },
      });
      expect(resolver.playlistCalls[0]?.request.playlistLimit).toBe(MAX_QUEUE_LENGTH);
      expect(lookedUp()).toEqual(['aaaaaaaaaaa']);
      expect(session().current?.source).toBe(sourceOf(0));
      expect(player.nowPlaying?.track.title).toBe('Track aaaaaaaaaaa');
      expect(player.upcoming.map(({ title }) => title)).toEqual([
        'Listed bbbbbbbbbbb',
        'Listed ccccccccccc',
      ]);
      expect(logger.contextOf('info', 'playlist resolved')).toMatchObject({
        tracks: 3,
        truncated: false,
      });
    });

    it('gives each video its own request', async () => {
      let next = 0;
      player = new GuildPlayer({
        guildId: 'guild-1',
        logger,
        requestIds: () => `request-${++next}`,
        resolver,
        suggester: resolver,
        voice,
      });
      await playPlaylist(['aaaaaaaaaaa', 'bbbbbbbbbbb']);

      expect(player.withdraw('request-2', 'user')).toMatchObject({
        playing: false,
        track: { id: 'bbbbbbbbbbb' },
      });
    });

    it('looks up the first video while it joins the voice channel', async () => {
      voice.manual = true;
      resolver.playlist = { ids: ['aaaaaaaaaaa', 'bbbbbbbbbbb'] };
      const play = player.play(playlistRequest());
      await flush();

      expect(voice.calls).toHaveLength(1);
      expect(lookedUp()).toEqual(['aaaaaaaaaaa']);

      voice.calls[0]?.deferred.resolve(session());
      await play;
      await flush();
      expect(lookedUp()).toEqual(['aaaaaaaaaaa']);
      expect(session().current?.source).toBe(sourceOf(0));
    });

    it('shows the listed video until its lookup completes', async () => {
      const observer = new RecordingObserver();
      player = new GuildPlayer({
        guildId: 'guild-1',
        logger,
        observers: [observer],
        resolver,
        suggester: resolver,
        voice,
      });
      resolver.manual = true;
      await playPlaylist(['aaaaaaaaaaa']);

      expect(player.nowPlaying?.track.title).toBe('Listed aaaaaaaaaaa');
      expect(session().playbacks).toHaveLength(0);
      expect(observer.events).toEqual(['started:aaaaaaaaaaa']);

      resolver.calls[0]?.deferred.resolve(resolver.calls[0].result);
      await flush();
      expect(player.nowPlaying?.track.title).toBe('Track aaaaaaaaaaa');
      expect(session().playbacks).toHaveLength(1);
      expect(observer.events).toEqual(['started:aaaaaaaaaaa', 'changed']);
    });

    it('skips a video whose lookup fails', async () => {
      resolver.unavailable = new Set(['aaaaaaaaaaa']);
      await playPlaylist(['aaaaaaaaaaa', 'bbbbbbbbbbb']);

      expect(playingId()).toBe('bbbbbbbbbbb');
      expect(session().playbacks.map(({ source }) => source)).toEqual([sourceOf(1)]);
      expect(logger.at('error')).toEqual([]);
      expect(logger.contextOf('warn', 'track playback failed')).toMatchObject({
        failure: 'private',
        trackId: 'aaaaaaaaaaa',
      });
    });

    it('skips a video while it is looked up, keeping the lookup for later', async () => {
      resolver.manual = true;
      await playPlaylist(['aaaaaaaaaaa', 'bbbbbbbbbbb']);

      expect(player.skip()).toBe(true);
      await flush();
      expect(playingId()).toBe('bbbbbbbbbbb');
      expect(resolver.calls[0]?.signal.aborted).toBe(false);

      resolver.calls[1]?.deferred.resolve(resolver.calls[1].result);
      await flush();
      expect(session().playbacks.map(({ source }) => source)).toEqual([sourceOf(1)]);
    });

    it('plays a video it is still looking up from where it was sought to', async () => {
      resolver.manual = true;
      await playPlaylist(['aaaaaaaaaaa']);

      expect(player.seek(60_000)).toBe(true);
      await flush();
      resolver.calls[0]?.deferred.resolve(resolver.calls[0].result);
      await flush();

      expect(startsOf()).toEqual([60_000]);
      expect(lookedUp()).toEqual(['aaaaaaaaaaa']);
    });

    it('cancels its lookups when playback stops', async () => {
      resolver.manual = true;
      await playPlaylist(['aaaaaaaaaaa', 'bbbbbbbbbbb']);

      expect(player.stop()).toBe(true);

      expect(resolver.calls[0]?.signal.aborted).toBe(true);
      expect(player.upcoming).toEqual([]);
    });

    it('queues the videos next, in their order', async () => {
      await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb');

      const result = await playPlaylist(['ccccccccccc', 'ddddddddddd'], true);

      expect(result).toMatchObject({ position: 1, status: 'queued', track: { id: 'ccccccccccc' } });
      expect(upcomingIds()).toEqual(['ccccccccccc', 'ddddddddddd', 'bbbbbbbbbbb']);
      expect(lookedUp()).toEqual(['aaaaaaaaaaa', 'bbbbbbbbbbb']);
    });

    it('tells when the first video starts, from the durations the playlist lists', async () => {
      await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb');
      session().elapsedMs = 13_000;

      const result = await playPlaylist(['ccccccccccc', 'ddddddddddd']);

      expect(result).toMatchObject({ position: 2, startsInMs: 413_000, status: 'queued' });
    });

    it('queues as many videos as the queue has room for', async () => {
      player = new GuildPlayer({
        guildId: 'guild-1',
        logger,
        maxQueueLength: 3,
        resolver,
        suggester: resolver,
        voice,
      });
      await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb');

      const result = await playPlaylist(['ccccccccccc', 'ddddddddddd', 'eeeeeeeeeee']);

      expect(result).toMatchObject({ playlist: { complete: false, count: 2 }, position: 2 });
      expect(upcomingIds()).toEqual(['bbbbbbbbbbb', 'ccccccccccc', 'ddddddddddd']);
      expect(resolver.playlistCalls[0]?.request.playlistLimit).toBe(3);
    });

    it('keeps room for the requests still resolving', async () => {
      player = new GuildPlayer({
        guildId: 'guild-1',
        logger,
        maxQueueLength: 3,
        resolver,
        suggester: resolver,
        voice,
      });
      await playAll('aaaaaaaaaaa');
      resolver.playlist = { ids: ['ccccccccccc', 'ddddddddddd', 'eeeeeeeeeee'] };
      const playlist = player.play(playlistRequest());
      resolver.manual = true;
      const pending = player.play(request('bbbbbbbbbbb'));

      await expect(playlist).resolves.toMatchObject({ playlist: { complete: false, count: 2 } });
      resolver.calls[1]?.deferred.resolve(resolver.calls[1].result);
      await pending;
      expect(upcomingIds()).toEqual(['ccccccccccc', 'ddddddddddd', 'bbbbbbbbbbb']);
    });

    it('reports a playlist longer than it lists as incomplete', async () => {
      player = new GuildPlayer({
        guildId: 'guild-1',
        logger,
        maxQueueLength: 2,
        resolver,
        suggester: resolver,
        voice,
      });

      const result = await playPlaylist(['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc']);

      expect(result).toMatchObject({ playlist: { complete: false, count: 2 } });
    });

    it('refuses a playlist that lists nothing, without joining', async () => {
      resolver.playlist = { ids: [] };

      await expect(player.play(playlistRequest())).rejects.toBeInstanceOf(EmptyPlaylistError);
      expect(voice.calls).toHaveLength(0);
      expect(player.isIdle).toBe(true);
    });

    it('goes back to a video without looking it up again', async () => {
      await playPlaylist(['aaaaaaaaaaa', 'bbbbbbbbbbb']);
      await finish();

      await goBack();

      expect(playingId()).toBe('aaaaaaaaaaa');
      expect(session().current?.source).toBe(sourceOf(0));
      expect(lookedUp()).toEqual(['aaaaaaaaaaa', 'bbbbbbbbbbb']);
    });

    describe('preloading', () => {
      beforeEach(() => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      });

      afterEach(() => {
        vi.useRealTimers();
      });

      it('looks up the next video to preload it', async () => {
        await playPlaylist(['aaaaaaaaaaa', 'bbbbbbbbbbb']);
        expect(lookedUp()).toEqual(['aaaaaaaaaaa']);

        reachPreloadWindow();
        await flush();
        expect(lookedUp()).toEqual(['aaaaaaaaaaa', 'bbbbbbbbbbb']);
        expect(session().preloaded).toBe(sourceOf(1));

        await finish();
        expect(session().current?.source).toBe(sourceOf(1));
        expect(lookedUp()).toEqual(['aaaaaaaaaaa', 'bbbbbbbbbbb']);
      });

      it('hands a preload still being looked up over to the video when its turn comes', async () => {
        await playPlaylist(['aaaaaaaaaaa', 'bbbbbbbbbbb']);
        resolver.manual = true;
        reachPreloadWindow();
        await finish();
        expect(playingId()).toBe('bbbbbbbbbbb');
        expect(session().playbacks).toHaveLength(1);

        resolver.calls[1]?.deferred.resolve(resolver.calls[1].result);
        await flush();

        expect(lookedUp()).toEqual(['aaaaaaaaaaa', 'bbbbbbbbbbb']);
        expect(session().current?.source).toBe(sourceOf(1));
        expect(session().preloads.map(({ signal }) => signal.aborted)).toEqual([false]);
      });

      it('looks a video up again when its turn comes if the preload lookup failed', async () => {
        await playPlaylist(['aaaaaaaaaaa', 'bbbbbbbbbbb']);
        resolver.unavailable = new Set(['bbbbbbbbbbb']);
        reachPreloadWindow();
        await flush();
        expect(session().preloaded).toBeUndefined();

        resolver.unavailable = new Set();
        await finish();

        expect(lookedUp()).toEqual(['aaaaaaaaaaa', 'bbbbbbbbbbb', 'bbbbbbbbbbb']);
        expect(session().current?.source).toBe(sourceOf(2));
      });

      it('does not preload a video that left the queue while it was looked up', async () => {
        await playPlaylist(['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc']);
        resolver.manual = true;
        reachPreloadWindow();
        player.remove(1);
        await flush();
        const [, removed, next] = resolver.calls;

        removed?.deferred.resolve(removed.result);
        next?.deferred.resolve(next.result);
        await flush();

        expect(lookedUp()).toEqual(['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc']);
        expect(session().preloads.map(({ source }) => source)).toEqual([sourceOf(2)]);
      });

      it('does not look a video up twice when its first lookup failed at its turn', async () => {
        resolver.unavailable = new Set(['aaaaaaaaaaa']);
        await playPlaylist(['aaaaaaaaaaa', 'bbbbbbbbbbb']);

        expect(lookedUp()).toEqual(['aaaaaaaaaaa', 'bbbbbbbbbbb']);
      });
    });
  });

  describe('observer', () => {
    let observer: RecordingObserver;

    beforeEach(() => {
      observer = new RecordingObserver();
      player = new GuildPlayer({
        guildId: 'guild-1',
        logger,
        observers: [observer],
        onIdle,
        resolver,
        suggester: resolver,
        voice,
      });
    });

    it('reports each track start, queue change and the end of the queue in order', async () => {
      await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb');
      session().current?.finish();
      await flush();
      session().current?.finish();
      await flush();

      expect(observer.events).toEqual([
        'started:aaaaaaaaaaa',
        'changed',
        'started:bbbbbbbbbbb',
        'ended:finished',
      ]);
    });

    it('reports controls and queue edits that change something', async () => {
      await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc');
      observer.events.length = 0;

      player.pause();
      player.pause();
      player.resume();
      player.setLoop('queue');
      player.shuffle();
      player.move(1, 2);
      player.remove(1);
      player.clear();
      player.clear();

      expect(observer.events).toEqual(Array.from({ length: 7 }, () => 'changed'));
    });

    it('reports requests withdrawn or swapped in the queue', async () => {
      await playAll('aaaaaaaaaaa');
      const second = await player.play(request('bbbbbbbbbbb'));
      const third = await player.play(request('ccccccccccc'));
      observer.events.length = 0;

      await player.swap({
        query: trackUrl('zzzzzzzzzzz'),
        requestId: second.requestId,
        userId: 'user',
        voiceChannelId: 'voice-1',
      });
      player.withdraw(third.requestId, 'user');

      expect(observer.events).toEqual(['changed', 'changed']);
    });

    it.each([
      ['stopped', (target: GuildPlayer) => target.stop()],
      [
        'connection-lost',
        () => {
          voice.calls[0]?.options.onLost(new Error('disconnected'));
        },
      ],
    ] as const)('reports playback that ended as %s', async (reason, end) => {
      await playAll('aaaaaaaaaaa');

      end(player);

      expect(observer.events).toEqual(['started:aaaaaaaaaaa', `ended:${reason}`]);
      expect(onIdle).toHaveBeenCalledOnce();
    });

    it('reports leaving an empty channel', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        await playAll('aaaaaaaaaaa');
        player.updateListeners('voice-1', 0);
        vi.advanceTimersByTime(EMPTY_CHANNEL_TIMEOUT_MS);

        expect(observer.events.at(-1)).toBe('ended:channel-empty');
      } finally {
        vi.useRealTimers();
      }
    });

    it('reports a track that failed to play, then what plays next', async () => {
      await playAll('aaaaaaaaaaa', 'bbbbbbbbbbb');

      session().current?.fail(new Error('ffmpeg exited with code 1'));
      await flush();
      session().current?.finish();
      await flush();

      expect(observer.events).toEqual([
        'started:aaaaaaaaaaa',
        'changed',
        'failed:aaaaaaaaaaa:playback',
        'started:bbbbbbbbbbb',
        'ended:finished',
      ]);
    });

    it('reports why a listed video could not be played', async () => {
      resolver.unavailable = new Set(['aaaaaaaaaaa']);
      await playPlaylist(['aaaaaaaaaaa']);

      expect(observer.events).toEqual([
        'started:aaaaaaaaaaa',
        'failed:aaaaaaaaaaa:private',
        'ended:finished',
      ]);
    });

    it('reports nothing for requests that never started a track', async () => {
      resolver.failWith = new TrackUnavailableError('not-found');
      await expect(player.play(request('aaaaaaaaaaa'))).rejects.toThrow(TrackUnavailableError);
      resolver.failWith = undefined;
      voice.failWith = new VoiceConnectionError('timed out');
      await expect(player.play(request('bbbbbbbbbbb'))).rejects.toThrow(VoiceConnectionError);

      expect(observer.events).toEqual([]);
    });

    it('reports nothing once disposed', async () => {
      await playAll('aaaaaaaaaaa');

      player.dispose();

      expect(observer.events).toEqual(['started:aaaaaaaaaaa']);
    });

    it('keeps playing and telling the other observers when one throws', async () => {
      const broken = new RecordingObserver();
      broken.trackStarted = () => {
        throw new Error('broken observer');
      };
      player = new GuildPlayer({
        guildId: 'guild-1',
        logger,
        observers: [broken, observer],
        resolver,
        suggester: resolver,
        voice,
      });

      await playAll('aaaaaaaaaaa');

      expect(playingId()).toBe('aaaaaaaaaaa');
      expect(observer.events).toEqual(['started:aaaaaaaaaaa']);
      expect(logger.at('error')).toMatchObject([{ message: 'playback observer failed' }]);
    });
  });

  describe('disposal', () => {
    it('releases resources and rejects further work', async () => {
      await player.play(request('aaaaaaaaaaa'));
      await flush();

      player.dispose();

      expect(player.isDisposed).toBe(true);
      expect(session().destroyed).toBe(true);
      expect(player.state.status).toBe('idle');
      await expect(player.play(request('bbbbbbbbbbb'))).rejects.toThrow(PlayerUnavailableError);
      expect(player.pause()).toBe(false);
      expect(player.skip()).toBe(false);
      expect(player.stop()).toBe(false);
      expect(onIdle).not.toHaveBeenCalled();
    });

    it('fails pending requests as unavailable', async () => {
      resolver.manual = true;
      const pending = player.play(request('aaaaaaaaaaa'));
      await flush();

      player.dispose();
      player.dispose();

      await expect(pending).rejects.toThrow(PlayerUnavailableError);
    });
  });
});
