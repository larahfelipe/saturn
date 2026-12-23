import type { LoopMode } from '../../domain/music/LoopMode.ts';
import { canTransition, IDLE, isActive, transition } from '../../domain/music/PlaybackState.ts';
import type { PlaybackEvent, PlaybackState } from '../../domain/music/PlaybackState.ts';
import type { Track } from '../../domain/music/Track.ts';
import { TrackQueue } from '../../domain/music/TrackQueue.ts';
import {
  AlreadyPlayingError,
  EmptyPlaylistError,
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
  trackFailure,
  VoiceConnectionError,
} from '../errors.ts';
import type { Logger } from '../ports/Logger.ts';
import type { PlaybackEndReason, PlaybackObserver } from '../ports/PlaybackObserver.ts';
import type {
  AudioSource,
  ResolvedPlaylist,
  ResolvedTrack,
  TrackAlternative,
  TrackResolver,
  TrackSuggester,
} from '../ports/TrackResolver.ts';
import type { AudioSession, VoiceConnector } from '../ports/Voice.ts';

export interface NowPlaying {
  readonly autoplay: boolean;
  /** Whether autoplay chose the track, for the member who turned it on. */
  readonly autoplayed: boolean;
  readonly channelId: string | undefined;
  readonly elapsedMs: number;
  readonly hasPrevious: boolean;
  readonly loop: LoopMode;
  readonly paused: boolean;
  readonly track: Track;
}

export interface PlayRequest {
  readonly next?: boolean;
  readonly query: string;
  readonly requestedBy: string;
  readonly voiceChannelId: string;
}

/**
 * What a request queued: the first of its tracks, with its position and
 * request ID, and the playlist the tracks came from, if any.
 */
export type PlayResult =
  | {
      readonly alternatives: readonly TrackAlternative[];
      readonly playlist?: QueuedPlaylist;
      readonly position: number;
      readonly requestId: string;
      readonly startsInMs: number | undefined;
      readonly status: 'queued';
      readonly track: Track;
    }
  | {
      readonly alternatives: readonly TrackAlternative[];
      readonly playlist?: QueuedPlaylist;
      readonly requestId: string;
      readonly status: 'playing';
      readonly track: Track;
    };

export interface QueuedPlaylist {
  /** Whether every video the playlist holds was queued. */
  readonly complete: boolean;
  /** How many of its videos were queued, from the first on. */
  readonly count: number;
  readonly title: string;
  readonly url: string;
}

export interface RadioRequest {
  readonly played: readonly Track[];
  readonly requestedBy: string;
  readonly seed: Track;
  readonly voiceChannelId: string;
}

export interface ReplayRequest {
  readonly requestedBy: string;
  readonly tracks: readonly Track[];
  readonly voiceChannelId: string;
}

export interface ReplayResult {
  readonly count: number;
  readonly track: Track;
}

export interface SwapRequest {
  readonly query: string;
  readonly requestId: string;
  readonly userId: string;
  readonly voiceChannelId: string | undefined;
}

export type SwapResult =
  | {
      readonly position: number;
      readonly previous: Track;
      readonly startsInMs: number | undefined;
      readonly status: 'queued';
      readonly track: Track;
    }
  | { readonly previous: Track; readonly status: 'playing'; readonly track: Track };

export interface Withdrawal {
  /** Whether the track was playing, and was skipped. */
  readonly playing: boolean;
  readonly track: Track;
}

interface QueueEntry {
  /** Chosen by autoplay, not requested. */
  readonly autoplay?: true;
  readonly requestId: string;
  /** Unknown for a playlist's video until it is looked up, shortly before it plays. */
  source: AudioSource | undefined;
  track: Track;
}

export const MAX_QUEUE_LENGTH = 100;
export const HISTORY_LENGTH = 20;
export const EMPTY_CHANNEL_TIMEOUT_MS = 30_000;
/** How long before the current track ends the next one's stream is opened. */
export const PRELOAD_LEAD_MS = 15_000;

export interface GuildPlayerOptions {
  readonly emptyChannelTimeoutMs?: number;
  readonly guildId: string;
  readonly logger: Logger;
  readonly maxQueueLength?: number;
  /** Hear what the player does, each in turn; one that throws does not keep the others from hearing it. */
  readonly observers?: readonly PlaybackObserver[];
  readonly onIdle?: () => void;
  readonly preloadLeadMs?: number;
  readonly requestIds?: () => string;
  readonly resolver: TrackResolver;
  /** Finds the songs autoplay picks from. */
  readonly suggester: TrackSuggester;
  readonly voice: VoiceConnector;
}

/**
 * Playback coordinator for one guild.
 *
 * Play requests resolve concurrently and enqueue one at a time, in arrival
 * order. The first request reserves its voice channel and joins it once its
 * track has resolved, so a failed lookup never joins; later requests share
 * that join, and once the last request has failed, the player leaves or frees
 * the reservation. Controls are synchronous state changes, so they never wait
 * behind a slow request. Each activation owns an epoch `AbortController`;
 * stopping aborts it, which cancels in-flight resolution, connection and
 * playback, and makes every continuation of that epoch a no-op. Shortly before
 * a track ends, the next one is preloaded so it starts without waiting for its
 * stream.
 *
 * A playlist queues its videos as the playlist describes them. Each is looked
 * up once: when it is preloaded or its turn comes, whichever is first, and
 * the first video while the player joins. A lookup that fails for a preload
 * is tried once more when the video's turn comes.
 *
 * Autoplay, once on, queues a song like the current one when nothing else
 * would play next: as the current song nears its end, or once the queue ran
 * out, for example after a skip. It picks once per song, never a live stream
 * or a song played lately, and gives up its pick to any song a member queues.
 *
 * Looping puts a track that ended back in the queue: at the front for a track
 * loop, unless it was skipped, and at the end for a queue loop. A failed track
 * is never put back, and the mode is reset when playback ends.
 *
 * Each request keeps an ID while it is queued or playing, looped or not, so
 * its requester can withdraw it or swap it for another video.
 *
 * Tracks that played are remembered, newest last, so `previous` can go back
 * through them. A failed, withdrawn or replaced track is not remembered, nor
 * one that plays again at once.
 *
 * Seeking plays the current track again from a position, as the same play of
 * it: observers hear no new start, and the track goes back to the queue or
 * the history only once, when it ends.
 */
export class GuildPlayer {
  readonly guildId: string;

  get channelId(): string | undefined {
    return this.#session?.channelId ?? this.#target;
  }
  get isActive(): boolean {
    return isActive(this.#state);
  }
  get isDisposed(): boolean {
    return this.#disposed;
  }
  get isIdle(): boolean {
    return !this.isActive && this.#pending === 0;
  }
  get nowPlaying(): NowPlaying | undefined {
    const state = this.#state;
    if (state.status !== 'playing' && state.status !== 'paused') return undefined;
    return {
      autoplay: this.#autoplay !== undefined,
      autoplayed: this.#current?.autoplay === true,
      channelId: this.channelId,
      elapsedMs: this.#session?.elapsedMs ?? 0,
      hasPrevious: this.#history.length > 0,
      loop: this.#loop,
      paused: state.status === 'paused',
      track: state.current,
    };
  }
  get state(): PlaybackState<Track> {
    return this.#state;
  }

  get upcoming(): readonly Track[] {
    return this.#queue.snapshot().map(({ track }) => track);
  }

  /** Whether observers heard a track start since playback last ended. */
  #announced = false;
  /** The member who turned autoplay on, while it is on. */
  #autoplay: string | undefined;
  /** The song autoplay last picked a song after; it picks once per song. */
  #autoplaySeed: QueueEntry | undefined;
  #connection: Promise<AudioSession> | undefined;
  #current: QueueEntry | undefined;
  #disposed = false;
  /** The current track once taken out: the loop does not put it back, nor the history keep it. */
  #dropped: QueueEntry | undefined;
  readonly #emptyChannelTimeoutMs: number;
  #emptyChannelTimer: ReturnType<typeof setTimeout> | undefined;
  #epoch = new AbortController();
  #history: readonly QueueEntry[] = [];
  readonly #logger: Logger;
  readonly #lookups = new WeakMap<QueueEntry, Promise<AudioSource>>();
  #loop: LoopMode = 'off';
  readonly #maxQueueLength: number;
  readonly #observers: readonly PlaybackObserver[];
  readonly #onIdle: (() => void) | undefined;
  #pending = 0;
  /** The song autoplay queued, until it starts. */
  #pick: QueueEntry | undefined;
  /** Whether autoplay is looking for a song, which it does for one song at a time. */
  #picking = false;
  #preload: { readonly controller: AbortController; readonly entry: QueueEntry } | undefined;
  #preloadDue = false;
  readonly #preloadLeadMs: number;
  #preloadTimer: ReturnType<typeof setTimeout> | undefined;
  readonly #queue = new TrackQueue<QueueEntry>();
  readonly #requestIds: () => string;
  readonly #resolver: TrackResolver;
  /** Where the current track plays again from, once its playback has stopped. */
  #seek: { readonly entry: QueueEntry; readonly positionMs: number } | undefined;
  #session: AudioSession | undefined;
  #state: PlaybackState<Track> = IDLE;
  readonly #suggester: TrackSuggester;
  #tail: Promise<unknown> = Promise.resolve();

  #target: string | undefined;
  #track: AbortController | undefined;
  readonly #voice: VoiceConnector;

  constructor(options: GuildPlayerOptions) {
    this.guildId = options.guildId;
    this.#resolver = options.resolver;
    this.#suggester = options.suggester;
    this.#voice = options.voice;
    this.#logger = options.logger;
    this.#maxQueueLength = options.maxQueueLength ?? MAX_QUEUE_LENGTH;
    this.#emptyChannelTimeoutMs = options.emptyChannelTimeoutMs ?? EMPTY_CHANNEL_TIMEOUT_MS;
    this.#observers = options.observers ?? [];
    this.#onIdle = options.onIdle;
    this.#preloadLeadMs = options.preloadLeadMs ?? PRELOAD_LEAD_MS;
    this.#requestIds = options.requestIds ?? (() => crypto.randomUUID());
  }

  assertListener(voiceChannelId: string | undefined): void {
    const channelId = this.channelId;
    if (channelId !== undefined && channelId !== voiceChannelId) throw new NotListeningError();
  }

  clear(): number {
    const removed = this.#queue.clear().length;
    this.#refreshPreload();
    if (removed > 0) this.#changed();
    return removed;
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    if (!this.isIdle) this.#halt(new PlayerUnavailableError(), 'stopped');
  }

  move(from: number, to: number): Track {
    const entry = this.#queue.move(from, to);
    if (entry === undefined) throw new QueuePositionError(this.#queue.size);
    this.#refreshPreload();
    this.#changed();
    return entry.track;
  }

  pause(): boolean {
    return this.#control({ type: 'pause' }, (session) => session.pause());
  }

  async play(request: PlayRequest): Promise<PlayResult> {
    return this.#request(request.voiceChannelId, async (epoch) => {
      const { query, requestedBy } = request;
      const requestedAt = performance.now();
      const resolution = this.#resolver.resolve(
        { playlistLimit: this.#maxQueueLength, query, requestedBy },
        epoch,
      );
      resolution.then(
        (resolved) => {
          const lookupMs = millisecondsSince(requestedAt);
          if ('tracks' in resolved) {
            const { tracks, truncated } = resolved;
            this.#logger.info({ lookupMs, tracks: tracks.length, truncated }, 'playlist resolved');
          } else {
            this.#logger.info({ lookupMs, trackId: resolved.track.id }, 'track resolved');
          }
        },
        () => undefined,
      );
      return this.#serialize(() => this.#play(request, resolution, epoch));
    });
  }

  /**
   * Plays the track before the current one, then the current one again. A
   * track the queue loop put back leaves the end of the queue, so going back
   * through a loop plays nothing twice. False when no track plays.
   */
  previous(): boolean {
    if (!this.#hasTrack()) return false;
    const entry = this.#history.at(-1);
    if (entry === undefined) throw new NoPreviousTrackError();
    this.#history = this.#history.slice(0, -1);
    const looped = this.#queue.snapshot().indexOf(entry);
    if (looped !== -1) this.#queue.remove(looped + 1);
    const current = this.#playing();
    if (current !== undefined) this.#queue.enqueueNext(current);
    this.#queue.enqueueNext(entry);
    if (current === undefined) this.#refreshPreload();
    else this.#drop(current);
    return true;
  }

  remove(position: number): Track {
    const entry = this.#queue.remove(position);
    if (entry === undefined) throw new QueuePositionError(this.#queue.size);
    this.#refreshPreload();
    this.#changed();
    return entry.track;
  }

  /** Plays `tracks` again from the first, as songs the member requested. */
  async replay(request: ReplayRequest): Promise<ReplayResult> {
    const { requestedBy, tracks, voiceChannelId } = request;
    return this.#request(
      voiceChannelId,
      (epoch) =>
        this.#serialize(async () => {
          epoch.throwIfAborted();
          const entries = tracks.map((track): QueueEntry => ({
            requestId: this.#requestIds(),
            source: undefined,
            track: { ...track, requestedBy },
          }));
          const { first, queued, session } = await this.#admit(
            entries,
            voiceChannelId,
            false,
            epoch,
          );
          if (!this.#start(session, epoch)) this.#changed();
          return { count: queued.length, track: first.track };
        }),
      { fresh: true },
    );
  }

  resume(): boolean {
    return this.#control({ type: 'resume' }, (session) => session.resume());
  }

  /**
   * Plays the current track from `positionMs`, resuming it if paused. False
   * when no track plays.
   */
  seek(positionMs: number): boolean {
    const entry = this.#hasTrack() ? this.#playing() : undefined;
    if (entry === undefined) return false;
    const { durationMs } = entry.track;
    if (durationMs === 0) throw new SeekUnavailableError();
    if (!Number.isSafeInteger(positionMs) || positionMs < 0 || positionMs >= durationMs) {
      throw new SeekPositionError(durationMs);
    }
    this.#seek = { entry, positionMs };
    this.#track?.abort();
    if (this.#state.status === 'paused') this.#setState({ type: 'resume' });
    return true;
  }

  /**
   * Turns autoplay on, for `userId`, or off while a track plays; false when
   * none does. Turning it off takes its pick out of the queue.
   */
  setAutoplay(enabled: boolean, userId: string): boolean {
    if (!this.#hasTrack()) return false;
    if (enabled) {
      this.#autoplay = userId;
    } else {
      this.#autoplay = undefined;
      this.#autoplaySeed = undefined;
      this.#unqueuePick();
    }
    this.#refreshPreload();
    this.#changed();
    return true;
  }

  /** Sets the loop mode while a track plays; false when none does. */
  setLoop(mode: LoopMode): boolean {
    if (!this.#hasTrack()) return false;
    this.#loop = mode;
    this.#refreshPreload();
    this.#changed();
    return true;
  }

  shuffle(): number {
    this.#queue.shuffle();
    this.#refreshPreload();
    if (this.#queue.size > 0) this.#changed();
    return this.#queue.size;
  }

  skip(): boolean {
    if (!this.#hasTrack()) return false;
    this.#endTrack();
    return true;
  }

  skipTo(position: number): Track {
    const entry = this.#queue.skipTo(position);
    if (entry === undefined) throw new QueuePositionError(this.#queue.size);
    this.#refreshPreload();
    this.#changed();
    this.#endTrack();
    return entry.track;
  }

  /** Plays a song like `seed` that is not in `played`, and turns autoplay on for the member. */
  async startRadio(request: RadioRequest): Promise<Track> {
    const { played, requestedBy, seed, voiceChannelId } = request;
    return this.#request(
      voiceChannelId,
      async (epoch) => {
        const suggestions = await untilAborted(this.#suggester.suggest(seed), epoch);
        const taken = new Set([seed, ...played].map(({ url }) => url));
        const suggestion = suggestions.find(
          ({ durationMs, url }) => durationMs > 0 && !taken.has(url),
        );
        if (suggestion === undefined) throw new NoSuggestionsError();
        const resolution = this.#resolver.resolve({ query: suggestion.url, requestedBy }, epoch);
        resolution.catch(() => undefined);
        return this.#serialize(async () => {
          epoch.throwIfAborted();
          const { source, track } = await resolution;
          epoch.throwIfAborted();
          const entry: QueueEntry = {
            autoplay: true,
            requestId: this.#requestIds(),
            source,
            track,
          };
          const { session } = await this.#admit([entry], voiceChannelId, false, epoch);
          this.#autoplay = requestedBy;
          if (!this.#start(session, epoch)) this.#changed();
          return track;
        });
      },
      { fresh: true },
    );
  }

  stop(): boolean {
    if (this.#disposed || this.isIdle) return false;
    this.#halt(new PlaybackCancelledError(), 'stopped');
    return true;
  }

  /**
   * Plays another video for a request instead: in its place in the queue, or
   * at once, without looping back the replaced track, while it plays.
   */
  async swap(request: SwapRequest): Promise<SwapResult> {
    const { query, requestId, userId, voiceChannelId } = request;
    const { entry } = this.#find(requestId, userId);
    const epoch = this.#epoch.signal;
    let resolved: ResolvedTrack;
    try {
      resolved = await this.#resolver.resolve(
        { query, requestedBy: entry.track.requestedBy },
        epoch,
      );
    } catch (error) {
      if (epoch.aborted) throw new RequestNotFoundError();
      throw error;
    }
    if (epoch.aborted) throw new RequestNotFoundError();
    this.assertListener(voiceChannelId);
    const found = this.#find(requestId, userId);
    const replacement: QueueEntry = { requestId, source: resolved.source, track: resolved.track };
    const previous = found.entry.track;
    this.#forget(found.entry);
    if (found.position === undefined) {
      this.#queue.enqueueNext(replacement);
      this.#drop(found.entry);
      return { previous, status: 'playing', track: replacement.track };
    }
    this.#queue.replace(found.position, replacement);
    this.#refreshPreload();
    this.#changed();
    return {
      position: found.position,
      previous,
      startsInMs: this.#startsIn(found.position),
      status: 'queued',
      track: replacement.track,
    };
  }

  updateListeners(channelId: string, listeners: number): void {
    if (this.#disposed || !this.isActive || channelId !== this.channelId) return;
    if (listeners > 0) {
      clearTimeout(this.#emptyChannelTimer);
      this.#emptyChannelTimer = undefined;
    } else {
      this.#emptyChannelTimer ??= setTimeout(() => {
        this.#leaveEmptyChannel();
      }, this.#emptyChannelTimeoutMs);
    }
  }

  /** Removes a request from the queue or, while it plays, skips it without looping it back. */
  withdraw(requestId: string, userId: string): Withdrawal {
    const { entry, position } = this.#find(requestId, userId);
    this.#forget(entry);
    if (position === undefined) {
      this.#drop(entry);
      return { playing: true, track: entry.track };
    }
    this.#queue.remove(position);
    this.#refreshPreload();
    this.#changed();
    return { playing: false, track: entry.track };
  }

  async #admit(
    entries: readonly QueueEntry[],
    voiceChannelId: string,
    next: boolean,
    epoch: AbortSignal,
  ): Promise<{
    readonly first: QueueEntry;
    readonly position: number;
    readonly queued: readonly QueueEntry[];
    readonly session: AudioSession;
  }> {
    const [first] = entries;
    if (first === undefined) throw new EmptyPlaylistError();
    if (!this.#hasTrack()) void this.#load(first);
    const session = this.#session ?? (await this.#join(voiceChannelId, epoch));
    epoch.throwIfAborted();
    this.assertListener(voiceChannelId);
    this.#unqueuePick();
    const room = this.#maxQueueLength - this.#queue.size - (this.#pending - 1);
    const queued = entries.slice(0, Math.max(1, room));
    const position = this.#enqueue(queued, next);
    this.#refreshPreload();
    return { first, position, queued, session };
  }

  /**
   * Has autoplay queue a song like `seed`, as a request of the member who
   * turned it on, unless it already did for `seed`. The search counts as a
   * pending request, so the player waits for it once the queue ran out.
   */
  #autoplayAfter(seed: QueueEntry | undefined): void {
    const requestedBy = this.#autoplay;
    if (
      requestedBy === undefined ||
      seed === undefined ||
      this.#picking ||
      seed === this.#autoplaySeed
    ) {
      return;
    }
    this.#autoplaySeed = seed;
    this.#picking = true;
    this.#pending++;
    const epoch = this.#epoch.signal;
    this.#pickAfter(seed, requestedBy, epoch)
      .catch((error: unknown) => {
        if (!epoch.aborted) {
          this.#logger.warn({ err: error, trackId: seed.track.id }, 'autoplay failed');
        }
      })
      .finally(() => {
        this.#picking = false;
        this.#pending--;
        if (this.#pending === 0) this.#settle();
      });
  }

  #changed(): void {
    if (!this.#announced) return;
    this.#notify((observer) => {
      observer.playbackChanged(this.guildId);
    });
  }

  async #connect(channelId: string, epoch: AbortSignal): Promise<AudioSession> {
    this.#setState({ type: 'connect' });
    this.#target = channelId;
    const startedAt = performance.now();
    let session: AudioSession;
    try {
      session = await this.#voice.connect(
        { channelId, guildId: this.guildId },
        {
          onLost: (error) => {
            this.#handleLost(epoch, error);
          },
          signal: epoch,
        },
      );
    } catch (error) {
      epoch.throwIfAborted();
      // The failed join stays shared until the last request settles, so the
      // requests waiting for it fail with it instead of joining again.
      clearTimeout(this.#emptyChannelTimer);
      this.#emptyChannelTimer = undefined;
      this.#setState({ type: 'finish' });
      throw error;
    }
    if (epoch.aborted) {
      session.destroy();
      epoch.throwIfAborted();
    }
    this.#session = session;
    this.#logger.info({ channelId, joinMs: millisecondsSince(startedAt) }, 'voice channel joined');
    return session;
  }

  #control(event: PlaybackEvent<Track>, apply: (session: AudioSession) => boolean): boolean {
    if (
      this.#disposed ||
      this.#session === undefined ||
      !canTransition(this.#state, event) ||
      !apply(this.#session)
    )
      return false;
    const previous = this.#state.status;
    this.#setState(event);
    if (this.#state.status !== previous) this.#changed();
    return true;
  }

  #disconnect(): void {
    this.#autoplay = undefined;
    this.#autoplaySeed = undefined;
    this.#pick = undefined;
    this.#loop = 'off';
    this.#history = [];
    clearTimeout(this.#emptyChannelTimer);
    this.#emptyChannelTimer = undefined;
    this.#endPreloadWindow();
    this.#releasePreload();
    this.#session?.destroy();
    this.#session = undefined;
    this.#connection = undefined;
    this.#target = undefined;
  }

  #drop(entry: QueueEntry): void {
    this.#dropped = entry;
    this.#endTrack();
    this.#refreshPreload();
  }

  #ended(reason: PlaybackEndReason): void {
    if (!this.#announced) return;
    this.#announced = false;
    this.#notify((observer) => {
      observer.playbackEnded(this.guildId, reason);
    });
  }

  #endPreloadWindow(): void {
    clearTimeout(this.#preloadTimer);
    this.#preloadTimer = undefined;
    this.#preloadDue = false;
  }

  /** Stops the current track for good, even when it was about to play again from a position. */
  #endTrack(): void {
    this.#seek = undefined;
    this.#track?.abort();
  }

  /** Queues `entries` in order, at the front or the end; the position of the first. */
  #enqueue(entries: readonly QueueEntry[], next: boolean): number {
    if (next) {
      for (const entry of entries.toReversed()) this.#queue.enqueueNext(entry);
      return 1;
    }
    const position = this.#queue.size + 1;
    for (const entry of entries) this.#queue.enqueue(entry);
    return position;
  }

  /**
   * Reports a track that could not be played. A video YouTube will not play
   * or a failed lookup is a warning; a failed stream or FFmpeg is an error.
   */
  #fail(entry: QueueEntry, error: unknown): void {
    const failure = trackFailure(error);
    const context = { err: error, failure, trackId: entry.track.id };
    if (failure === 'playback') this.#logger.error(context, 'track playback failed');
    else this.#logger.warn(context, 'track playback failed');
    this.#notify((observer) => {
      observer.trackFailed(this.guildId, entry.track, failure);
    });
  }

  /**
   * Finds a request of `userId` in the queue, or playing (no position) unless
   * it is already being skipped.
   */
  #find(
    requestId: string,
    userId: string,
  ): { readonly entry: QueueEntry; readonly position: number | undefined } {
    const queued = this.#queue.snapshot();
    const index = queued.findIndex((entry) => entry.requestId === requestId);
    const playing = this.#playing();
    const entry = index === -1 && playing?.requestId === requestId ? playing : queued[index];
    if (entry === undefined) throw new RequestNotFoundError();
    if (entry.track.requestedBy !== userId) throw new NotRequesterError();
    return { entry, position: index === -1 ? undefined : index + 1 };
  }

  #finish(): void {
    this.#current = undefined;
    this.#track = undefined;
    this.#disconnect();
    this.#setState({ type: 'finish' });
    this.#ended('finished');
    this.#notifyIfIdle();
  }

  #forget(entry: QueueEntry): void {
    this.#history = this.#history.filter((played) => played !== entry);
  }

  #halt(reason: Error, end: PlaybackEndReason): void {
    const epoch = this.#epoch;
    this.#epoch = new AbortController();
    epoch.abort(reason);

    this.#queue.clear();
    this.#current = undefined;
    this.#seek = undefined;
    this.#track = undefined;
    if (canTransition(this.#state, { type: 'stop' })) this.#setState({ type: 'stop' });
    this.#disconnect();
    if (this.#state.status === 'stopping') this.#setState({ type: 'stopped' });
    this.#ended(end);
    this.#notifyIfIdle();
  }

  #handleLost(epoch: AbortSignal, error: Error): void {
    if (epoch.aborted || epoch !== this.#epoch.signal) return;
    this.#logger.warn({ err: error }, 'voice connection lost');
    this.#halt(
      new VoiceConnectionError('Voice connection lost', { cause: error }),
      'connection-lost',
    );
  }

  #hasTrack(): boolean {
    return !this.#disposed && (this.#state.status === 'playing' || this.#state.status === 'paused');
  }

  #join(channelId: string, epoch: AbortSignal): Promise<AudioSession> {
    if (this.#connection === undefined) {
      this.#connection = this.#connect(channelId, epoch);
      this.#connection.catch(() => undefined);
    }
    return this.#connection;
  }

  #leaveEmptyChannel(): void {
    this.#emptyChannelTimer = undefined;
    if (this.#disposed || !this.isActive) return;
    this.#logger.info({ channelId: this.channelId }, 'leaving empty voice channel');
    this.#halt(new PlaybackCancelledError(), 'channel-empty');
  }

  /** The audio of `entry`, looking up a playlist's video the first time it is needed. */
  #load(entry: QueueEntry): Promise<AudioSource> {
    if (entry.source !== undefined) return Promise.resolve(entry.source);
    let lookup = this.#lookups.get(entry);
    if (lookup === undefined) {
      lookup = this.#lookUp(entry, this.#epoch.signal);
      lookup.catch(() => undefined);
      this.#lookups.set(entry, lookup);
    }
    return lookup;
  }

  async #lookUp(entry: QueueEntry, epoch: AbortSignal): Promise<AudioSource> {
    const startedAt = performance.now();
    const { source, track } = await this.#resolver.resolve(
      { query: entry.track.url, requestedBy: entry.track.requestedBy },
      epoch,
    );
    this.#logger.info(
      { lookupMs: millisecondsSince(startedAt), trackId: track.id },
      'track resolved',
    );
    entry.source = source;
    entry.track = track;
    return source;
  }

  #notify(event: (observer: PlaybackObserver) => void): void {
    if (this.#disposed) return;
    for (const observer of this.#observers) {
      try {
        event(observer);
      } catch (error) {
        this.#logger.error({ err: error }, 'playback observer failed');
      }
    }
  }

  #notifyIfIdle(): void {
    if (!this.#disposed && this.isIdle) this.#onIdle?.();
  }

  /**
   * Queues the first song YouTube suggests after `seed` that is no live stream
   * and has not played lately, nor is queued, if it is still wanted once it
   * has been looked up.
   */
  async #pickAfter(seed: QueueEntry, requestedBy: string, epoch: AbortSignal): Promise<void> {
    const startedAt = performance.now();
    const suggestions = await untilAborted(this.#suggester.suggest(seed.track), epoch);
    const taken = new Set(
      [seed, this.#current, ...this.#history, ...this.#queue.snapshot()].map(
        (entry) => entry?.track.url,
      ),
    );
    const suggestion = suggestions.find(({ durationMs, url }) => durationMs > 0 && !taken.has(url));
    if (suggestion === undefined) {
      this.#logger.info(
        { suggestions: suggestions.length, trackId: seed.track.id },
        'autoplay found nothing',
      );
      return;
    }
    const resolution = this.#resolver.resolve({ query: suggestion.url, requestedBy }, epoch);
    resolution.catch(() => undefined);
    await this.#serialize(async () => {
      const { source, track } = await resolution;
      epoch.throwIfAborted();
      const session = this.#session;
      if (session === undefined || !this.#wantsPick(seed)) return;
      const entry: QueueEntry = { autoplay: true, requestId: this.#requestIds(), source, track };
      this.#queue.enqueue(entry);
      this.#pick = entry;
      this.#logger.info(
        { lookupMs: millisecondsSince(startedAt), seedId: seed.track.id, trackId: track.id },
        'autoplay picked',
      );
      if (this.#start(session, epoch)) return;
      this.#refreshPreload();
      this.#changed();
    });
  }

  async #play(
    request: PlayRequest,
    resolution: Promise<ResolvedPlaylist | ResolvedTrack>,
    epoch: AbortSignal,
  ): Promise<PlayResult> {
    epoch.throwIfAborted();
    const resolved = await resolution;
    epoch.throwIfAborted();
    const entries: QueueEntry[] =
      'tracks' in resolved
        ? resolved.tracks.map((track) => ({
            requestId: this.#requestIds(),
            source: undefined,
            track,
          }))
        : [{ requestId: this.#requestIds(), source: resolved.source, track: resolved.track }];
    const { first, position, queued, session } = await this.#admit(
      entries,
      request.voiceChannelId,
      request.next === true,
      epoch,
    );
    const result = {
      alternatives: 'tracks' in resolved ? [] : (resolved.alternatives ?? []),
      requestId: first.requestId,
      track: first.track,
      ...('tracks' in resolved && {
        playlist: {
          complete: !resolved.truncated && queued.length === entries.length,
          count: queued.length,
          title: resolved.title,
          url: resolved.url,
        },
      }),
    };
    if (this.#start(session, epoch)) return { ...result, status: 'playing' };
    this.#changed();
    return { ...result, position, startsInMs: this.#startsIn(position), status: 'queued' };
  }

  /**
   * Plays `entry` to its end, again from each position it is sought to.
   * Resolves whether it was skipped, or rejects with the error that ended it.
   */
  async #playEntry(session: AudioSession, entry: QueueEntry, epoch: AbortSignal): Promise<boolean> {
    let startMs = 0;
    for (let sought = false; ; sought = true) {
      const track = new AbortController();
      this.#track = track;
      const signal = AbortSignal.any([epoch, track.signal]);
      try {
        const lookedUp = entry.source === undefined;
        const source = entry.source ?? (await untilAborted(this.#load(entry), signal));
        if (lookedUp) {
          signal.throwIfAborted();
          this.#setState({ track: entry.track, type: 'start' });
        }
        this.#releasePreload(startMs === 0 ? entry : undefined);
        const playback = session.play(source, signal, startMs);
        if (sought || lookedUp) this.#changed();
        this.#watchPreload(session, entry.track);
        await playback;
      } catch (error) {
        if (!signal.aborted) throw error;
      } finally {
        this.#endPreloadWindow();
      }
      const seek = this.#seek;
      this.#seek = undefined;
      if (seek?.entry !== entry || epoch.aborted) return track.signal.aborted;
      startMs = seek.positionMs;
    }
  }

  /** The current track, unless it is already being skipped. */
  #playing(): QueueEntry | undefined {
    if (this.#seek !== undefined) return this.#seek.entry;
    return this.#track?.signal.aborted === false ? this.#current : undefined;
  }

  /** Preloads whatever plays next, once the current track is about to end. */
  #refreshPreload(): void {
    const session = this.#session;
    if (session === undefined || !this.#preloadDue) return;
    const next = this.#upNext();
    if (next === undefined && this.#current !== this.#dropped) this.#autoplayAfter(this.#current);
    if (next === this.#preload?.entry) return;
    this.#releasePreload();
    if (next === undefined) return;
    const preload = { controller: new AbortController(), entry: next };
    this.#preload = preload;
    const signal = AbortSignal.any([this.#epoch.signal, preload.controller.signal]);
    if (next.source !== undefined) {
      session.preload(next.source, signal);
      return;
    }
    const lookup = this.#load(next);
    lookup.then(
      (source) => {
        if (this.#preload === preload && !signal.aborted) session.preload(source, signal);
      },
      () => {
        if (this.#lookups.get(next) === lookup) this.#lookups.delete(next);
      },
    );
  }

  /** Releases the preloaded track, unless it is `starting`, which the session takes over. */
  #releasePreload(starting?: QueueEntry): void {
    if (this.#preload?.entry !== starting) this.#preload?.controller.abort();
    this.#preload = undefined;
  }

  /** A `fresh` request starts a session, so it is refused unless the player is idle. */
  async #request<T>(
    voiceChannelId: string,
    run: (epoch: AbortSignal) => Promise<T>,
    { fresh = false }: { readonly fresh?: boolean } = {},
  ): Promise<T> {
    if (this.#disposed) throw new PlayerUnavailableError();
    if (fresh && !this.isIdle) throw new AlreadyPlayingError();
    this.assertListener(voiceChannelId);
    if (this.#queue.size + this.#pending >= this.#maxQueueLength) {
      throw new QueueFullError(this.#maxQueueLength);
    }
    const epoch = this.#epoch.signal;
    this.#target ??= voiceChannelId;
    this.#pending++;
    try {
      return await run(epoch);
    } finally {
      this.#pending--;
      if (this.#pending === 0) this.#settle();
    }
  }

  /**
   * Puts `entry` back in the queue as the loop mode asks, and remembers it
   * unless it plays again at once. Nothing happens once playback stopped or
   * the entry was dropped.
   */
  #retire(entry: QueueEntry, epoch: AbortSignal, skipped: boolean): void {
    if (epoch.aborted || entry === this.#dropped) return;
    if (this.#loop === 'queue') this.#queue.enqueue(entry);
    else if (!skipped && this.#loop === 'track') this.#queue.enqueueNext(entry);
    if (this.#queue.peek() !== entry) {
      this.#history = [...this.#history, entry].slice(-HISTORY_LENGTH);
    }
  }

  async #runQueue(session: AudioSession, epoch: AbortSignal): Promise<void> {
    while (!epoch.aborted) {
      const entry = this.#queue.dequeue();
      if (entry === undefined) {
        if (this.#pending === 0) this.#autoplayAfter(this.#history.at(-1));
        if (this.#pending > 0) this.#wait();
        else this.#finish();
        return;
      }
      if (entry === this.#pick) this.#pick = undefined;

      this.#setState({ track: entry.track, type: 'start' });
      this.#dropped = undefined;
      this.#announced = true;
      this.#notify((observer) => {
        observer.trackStarted(this.guildId, entry.track);
      });
      this.#current = entry;
      let skipped: boolean;
      try {
        skipped = await this.#playEntry(session, entry, epoch);
      } catch (error) {
        this.#fail(entry, error);
        continue;
      }
      this.#retire(entry, epoch, skipped);
    }
  }

  #serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.#tail.then(operation);
    this.#tail = result.catch(() => undefined);
    return result;
  }

  #setState(event: PlaybackEvent<Track>): void {
    const previous = this.#state.status;
    this.#state = transition(this.#state, event);
    if (previous !== this.#state.status) {
      this.#logger.debug({ from: previous, to: this.#state.status }, 'playback state changed');
    }
  }

  /**
   * Ends what the last request left behind once no request remains, unless
   * autoplay picks a song to wait for instead.
   */
  #settle(): void {
    if (this.#state.status === 'waiting') {
      this.#autoplayAfter(this.#history.at(-1));
      if (this.#pending === 0) this.#finish();
    } else if (this.#state.status === 'connecting') {
      this.#halt(new PlaybackCancelledError(), 'stopped');
    } else {
      if (this.#state.status === 'idle') {
        this.#connection = undefined;
        this.#target = undefined;
      }
      this.#notifyIfIdle();
    }
  }

  /** Starts the playback loop when the player waits for a track; whether it did. */
  #start(session: AudioSession, epoch: AbortSignal): boolean {
    if (this.#state.status !== 'connecting' && this.#state.status !== 'waiting') return false;
    this.#runQueue(session, epoch).catch((error: unknown) => {
      this.#logger.error({ err: error }, 'playback loop failed');
      if (!epoch.aborted) this.#halt(new PlaybackCancelledError(), 'stopped');
    });
    return true;
  }

  /**
   * How long until the request at `position` starts: what remains of the
   * current track plus the tracks ahead. Unknown behind a live stream, and
   * while paused or the current track loops.
   */
  #startsIn(position: number): number | undefined {
    const current = this.#current?.track;
    if (current === undefined || this.#loop === 'track' || this.#state.status === 'paused') {
      return undefined;
    }
    const ahead = this.#queue
      .snapshot()
      .slice(0, position - 1)
      .map(({ track }) => track);
    const tracks = [current, ...ahead];
    if (tracks.some(({ durationMs }) => durationMs === 0)) return undefined;
    const totalMs = tracks.reduce((sum, { durationMs }) => sum + durationMs, 0);
    return totalMs - Math.min(this.#session?.elapsedMs ?? 0, current.durationMs);
  }

  /** Takes autoplay's pick out of the queue, so a member's songs play first, and lets it pick again. */
  #unqueuePick(): void {
    const pick = this.#pick;
    if (pick === undefined) return;
    this.#pick = undefined;
    const position = this.#queue.snapshot().indexOf(pick) + 1;
    if (position === 0) return;
    this.#queue.remove(position);
    this.#autoplaySeed = undefined;
  }

  /** The track that plays after the current one, counting the one the loop puts back. */
  #upNext(): QueueEntry | undefined {
    const current = this.#current === this.#dropped ? undefined : this.#current;
    if (current !== undefined && this.#loop === 'track') return current;
    return this.#queue.peek() ?? (this.#loop === 'queue' ? current : undefined);
  }

  #wait(): void {
    this.#current = undefined;
    this.#track = undefined;
    this.#setState({ type: 'wait' });
  }

  /**
   * Whether autoplay's pick after `seed` should still be queued: autoplay is
   * on, nothing is queued, and `seed` plays or the player waits after it.
   */
  #wantsPick(seed: QueueEntry): boolean {
    return (
      this.#autoplay !== undefined &&
      this.#queue.isEmpty &&
      (this.#state.status === 'waiting' || this.#current === seed)
    );
  }

  /** Opens the window for preloading once `track` is within the lead time of its end. */
  #watchPreload(session: AudioSession, track: Track): void {
    if (track.durationMs <= 0) return;
    const check = (): void => {
      const untilDueMs = track.durationMs - session.elapsedMs - this.#preloadLeadMs;
      if (untilDueMs > 0) {
        this.#preloadTimer = setTimeout(check, untilDueMs);
        return;
      }
      this.#preloadTimer = undefined;
      this.#preloadDue = true;
      this.#refreshPreload();
    };
    check();
  }
}

function millisecondsSince(start: number): number {
  return Math.round(performance.now() - start);
}

/** Settles as `promise` does, unless `signal` aborts first, rejecting with its reason. */
async function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  const { promise: aborted, reject } = Promise.withResolvers<never>();
  const onAbort = (): void => {
    reject(signal.reason);
  };
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    return await Promise.race([promise, aborted]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}
