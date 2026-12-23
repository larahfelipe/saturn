import { PassThrough } from 'node:stream';
import { setImmediate as nextMacrotask, setTimeout as sleep } from 'node:timers/promises';

import { TrackUnavailableError } from '../../src/application/errors.ts';
import type { TrackFailure } from '../../src/application/errors.ts';
import type { Logger } from '../../src/application/ports/Logger.ts';
import type {
  PlaybackEndReason,
  PlaybackObserver,
} from '../../src/application/ports/PlaybackObserver.ts';
import type {
  AudioSource,
  LinkFinder,
  QueryCompleter,
  QueueRequest,
  ResolvedPlaylist,
  ResolvedTrack,
  TrackAlternative,
  TrackRequest,
  TrackResolver,
  TrackSuggester,
} from '../../src/application/ports/TrackResolver.ts';
import type {
  AudioSession,
  ConnectOptions,
  VoiceConnector,
  VoiceTarget,
} from '../../src/application/ports/Voice.ts';
import type { Track, TrackChapter } from '../../src/domain/music/Track.ts';
import { makeTrack } from './tracks.ts';

export interface ConnectCall {
  readonly deferred: Deferred<AudioSession>;
  readonly options: ConnectOptions;
  readonly session: FakeAudioSession;
  readonly target: VoiceTarget;
}

export interface LogEntry {
  readonly context: Record<string, unknown>;
  readonly level: 'debug' | 'error' | 'info' | 'warn';
  readonly message: string | undefined;
}

export interface Playback {
  fail(error: Error): void;
  finish(): void;
  inProgress: boolean;
  readonly signal: AbortSignal;
  readonly source: AudioSource;
  readonly startMs: number;
}

export interface PreloadCall {
  readonly signal: AbortSignal;
  readonly source: AudioSource;
}

export interface RecordingLoggerOptions {
  readonly bindings?: Record<string, unknown>;
  readonly entries?: LogEntry[];
}

export interface ResolveCall {
  readonly deferred: Deferred<ResolvedTrack>;
  readonly request: TrackRequest;
  readonly result: ResolvedTrack;
  readonly signal: AbortSignal;
}

interface Deferred<T> {
  readonly promise: Promise<T>;
  reject(error: unknown): void;
  resolve(value: T): void;
}

export class FakeAudioSession implements AudioSession {
  channelId: string | undefined;
  destroyCount = 0;
  elapsedMs = 0;
  paused = false;
  readonly playbacks: Playback[] = [];
  readonly preloads: PreloadCall[] = [];
  readonly settleOnAbort: boolean;

  get current(): Playback | undefined {
    return this.playbacks.at(-1);
  }

  get destroyed(): boolean {
    return this.destroyCount > 0;
  }

  /** The source a `play` would start at once: the last preload, while not released. */
  get preloaded(): AudioSource | undefined {
    const last = this.preloads.at(-1);
    return last === undefined || last.signal.aborted ? undefined : last.source;
  }

  constructor(settleOnAbort = true, channelId?: string) {
    this.settleOnAbort = settleOnAbort;
    this.channelId = channelId;
  }

  destroy(): void {
    this.destroyCount++;
  }

  pause(): boolean {
    if (this.current?.inProgress !== true) return false;
    this.paused = true;
    return true;
  }

  play(source: AudioSource, signal: AbortSignal, startMs = 0): Promise<void> {
    const { promise, reject, resolve } = Promise.withResolvers<undefined>();
    this.elapsedMs = startMs;
    this.paused = false;
    const playback: Playback = {
      fail: (error) => {
        playback.inProgress = false;
        reject(error);
      },
      finish: () => {
        playback.inProgress = false;
        resolve(undefined);
      },
      inProgress: true,
      signal,
      source,
      startMs,
    };
    if (this.settleOnAbort) {
      signal.addEventListener(
        'abort',
        () => {
          playback.finish();
        },
        { once: true },
      );
    }
    this.playbacks.push(playback);
    return promise;
  }

  preload(source: AudioSource, signal: AbortSignal): void {
    this.preloads.push({ signal, source });
  }

  resume(): boolean {
    if (this.current?.inProgress !== true) return false;
    this.paused = false;
    return true;
  }
}

export class FakeResolver implements LinkFinder, QueryCompleter, TrackResolver, TrackSuggester {
  alternatives: readonly TrackAlternative[] | undefined;
  readonly calls: ResolveCall[] = [];
  chapters: readonly TrackChapter[] = [];
  readonly completed: string[] = [];
  completions: readonly string[] = [];
  durationMs: number | undefined;
  failWith: Error | undefined;
  manual = false;
  /** The videos a playlist link lists, each a video to look up again as its turn comes. */
  playlist: { readonly ids: readonly string[]; readonly title?: string } | undefined;
  readonly playlistCalls: { readonly request: QueueRequest; readonly signal: AbortSignal }[] = [];
  refuseWith: Error | undefined;
  readonly suggested: Track[] = [];
  suggestFailWith: Error | undefined;
  suggestions: readonly TrackAlternative[] = [];
  /** Videos whose lookups fail. */
  unavailable: ReadonlySet<string> = new Set();

  complete(query: string): Promise<readonly string[]> {
    this.completed.push(query);
    return Promise.resolve(this.completions);
  }

  findLink(text: string): string | undefined {
    return text.split(/\s+/).find((word) => URL.parse(word)?.protocol === 'https:');
  }

  resolve(request: QueueRequest, signal: AbortSignal): Promise<ResolvedPlaylist | ResolvedTrack>;
  resolve(request: TrackRequest, signal: AbortSignal): Promise<ResolvedTrack>;
  resolve(
    request: TrackRequest & { readonly playlistLimit?: number },
    signal: AbortSignal,
  ): Promise<ResolvedPlaylist | ResolvedTrack> {
    if (this.refuseWith !== undefined) throw this.refuseWith;
    const url = URL.parse(request.query);
    const { playlist } = this;
    const { playlistLimit } = request;
    if (
      playlist !== undefined &&
      playlistLimit !== undefined &&
      url?.searchParams.has('list') === true
    ) {
      this.playlistCalls.push({ request: { ...request, playlistLimit }, signal });
      return Promise.resolve({
        title: playlist.title ?? 'Mixtape',
        tracks: playlist.ids.slice(0, playlistLimit).map((id) =>
          makeTrack({
            id,
            requestedBy: request.requestedBy,
            title: `Listed ${id}`,
            ...(this.durationMs !== undefined && { durationMs: this.durationMs }),
          }),
        ),
        truncated: playlist.ids.length > playlistLimit,
        url: request.query,
      });
    }
    const id = url?.searchParams.get('v') ?? 'unknown';
    const result: ResolvedTrack = {
      ...(this.alternatives !== undefined && { alternatives: this.alternatives }),
      source: { open: () => new PassThrough() },
      track: makeTrack({
        chapters: this.chapters,
        id,
        requestedBy: request.requestedBy,
        ...(this.durationMs !== undefined && { durationMs: this.durationMs }),
      }),
    };
    const deferred = defer<ResolvedTrack>(signal);
    this.calls.push({ deferred, request, result, signal });
    if (this.failWith !== undefined) deferred.reject(this.failWith);
    else if (this.unavailable.has(id)) deferred.reject(new TrackUnavailableError('private'));
    else if (!this.manual) deferred.resolve(result);
    return deferred.promise;
  }

  suggest(track: Track): Promise<readonly TrackAlternative[]> {
    this.suggested.push(track);
    return this.suggestFailWith === undefined
      ? Promise.resolve(this.suggestions)
      : Promise.reject(this.suggestFailWith);
  }
}

export class FakeVoiceConnector implements VoiceConnector {
  readonly calls: ConnectCall[] = [];
  failWith: Error | undefined;
  manual = false;
  settleOnAbort = true;

  get lastSession(): FakeAudioSession | undefined {
    return this.calls.at(-1)?.session;
  }

  get sessions(): FakeAudioSession[] {
    return this.calls.map(({ session }) => session);
  }

  connect(target: VoiceTarget, options: ConnectOptions): Promise<AudioSession> {
    const session = new FakeAudioSession(this.settleOnAbort, target.channelId);
    const deferred = defer<AudioSession>(options.signal);
    this.calls.push({ deferred, options, session, target });
    if (this.failWith !== undefined) deferred.reject(this.failWith);
    else if (!this.manual) deferred.resolve(session);
    return deferred.promise;
  }
}

export class RecordingLogger implements Logger {
  readonly entries: LogEntry[];

  readonly #bindings: Record<string, unknown>;

  constructor(options: RecordingLoggerOptions = {}) {
    this.entries = options.entries ?? [];
    this.#bindings = options.bindings ?? {};
  }

  at(level: LogEntry['level']): LogEntry[] {
    return this.entries.filter((entry) => entry.level === level);
  }

  child(bindings: Record<string, unknown>): RecordingLogger {
    return new RecordingLogger({
      bindings: { ...this.#bindings, ...bindings },
      entries: this.entries,
    });
  }

  contextOf(level: LogEntry['level'], message: string): Record<string, unknown> | undefined {
    return this.at(level).find((entry) => entry.message === message)?.context;
  }

  debug(context: object, message?: string): void {
    this.#record('debug', context, message);
  }

  error(context: object, message?: string): void {
    this.#record('error', context, message);
  }

  info(context: object, message?: string): void {
    this.#record('info', context, message);
  }

  warn(context: object, message?: string): void {
    this.#record('warn', context, message);
  }

  #record(level: LogEntry['level'], context: object, message: string | undefined): void {
    this.entries.push({ context: { ...this.#bindings, ...context }, level, message });
  }
}

/** Records observer calls as `started:<trackId>`, `changed` and `ended:<reason>`. */
export class RecordingObserver implements PlaybackObserver {
  readonly events: string[] = [];

  playbackChanged(): void {
    this.events.push('changed');
  }

  playbackEnded(_guildId: string, reason: PlaybackEndReason): void {
    this.events.push(`ended:${reason}`);
  }

  trackFailed(_guildId: string, track: { readonly id: string }, failure: TrackFailure): void {
    this.events.push(`failed:${track.id}:${failure}`);
  }

  trackStarted(_guildId: string, track: { readonly id: string }): void {
    this.events.push(`started:${track.id}`);
  }
}

export async function flush(turns = 3): Promise<void> {
  for (let turn = 0; turn < turns; turn++) await nextMacrotask();
}

/**
 * Waits until the zero-delay timers scheduled so far have run, which Node runs
 * in order, then lets the work they started finish.
 */
export async function flushTimers(): Promise<void> {
  await sleep(0);
  await flush();
}

export function trackUrl(id: string): string {
  return `https://www.youtube.com/watch?v=${id}`;
}

function defer<T>(signal?: AbortSignal): Deferred<T> {
  const { promise, reject, resolve } = Promise.withResolvers<T>();
  signal?.addEventListener(
    'abort',
    () => {
      reject(signal.reason);
    },
    { once: true },
  );
  return { promise, reject, resolve };
}
