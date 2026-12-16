import { Readable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';

import {
  AudioPlayerStatus,
  createAudioResource,
  StreamType,
  VoiceConnectionDisconnectReason,
  VoiceConnectionStatus,
} from '@discordjs/voice';
import type {
  AudioPlayer,
  AudioPlayerError,
  AudioPlayerState,
  AudioResource,
  PlayerSubscription,
  VoiceConnection,
  VoiceConnectionState,
} from '@discordjs/voice';

import { AudioStreamError, VoiceConnectionError } from '../../application/errors.ts';
import type { Logger } from '../../application/ports/Logger.ts';
import type { AudioSource } from '../../application/ports/TrackResolver.ts';
import type { AudioSession } from '../../application/ports/Voice.ts';
import { encodeOggOpus } from './ffmpeg.ts';
import type { VoiceMetrics } from './VoiceMetrics.ts';
import { waitForStatus } from './waitForStatus.ts';

export interface DiscordAudioSessionOptions {
  readonly bitrateKbps: number;
  readonly connection: VoiceConnection;
  readonly ffmpegPath: string;
  readonly logger: Logger;
  readonly metrics?: VoiceMetrics | undefined;
  readonly onLost: (error: Error) => void;
  /** Plays Opus sources without encoding them again. */
  readonly passthrough: boolean;
  readonly player: AudioPlayer;
  readonly readyTimeoutMs: number;
  readonly reconnectTimeoutMs: number;
  readonly rejoinDelayMs: number;
  readonly startTimeoutMs: number;
}

const MAX_RECONNECT_ATTEMPTS = 5;
const CLOSE_CODE_DISCONNECTED = 4014;

interface ActiveTrack {
  ended(): void;
  failed(error: AudioPlayerError): void;
  readonly resource: AudioResource;
  started(): void;
  readonly startMs: number;
}

/** A source stream encoding into an audio resource, owned by `controller`. */
interface Pipeline {
  readonly completion: Promise<void>;
  readonly controller: AbortController;
  failed: boolean;
  readonly input: Readable;
  readonly passthrough: boolean;
  readonly resource: AudioResource;
  readonly source: AudioSource;
}

interface Preload {
  readonly onAbort: () => void;
  readonly pipeline: Pipeline;
  readonly signal: AbortSignal;
}

export class DiscordAudioSession implements AudioSession {
  get channelId(): string | undefined {
    return this.#connection.joinConfig.channelId ?? undefined;
  }
  get elapsedMs(): number {
    const active = this.#active;
    return active === undefined ? 0 : active.startMs + active.resource.playbackDuration;
  }

  #active: ActiveTrack | undefined;
  readonly #bitrateKbps: number;
  readonly #connection: VoiceConnection;
  readonly #ffmpegPath: string;
  readonly #lifetime = new AbortController();
  readonly #logger: Logger;
  readonly #metrics: VoiceMetrics | undefined;
  readonly #onLost: (error: Error) => void;
  readonly #passthrough: boolean;
  #paused = false;
  readonly #player: AudioPlayer;
  #preload: Preload | undefined;
  readonly #readyTimeoutMs: number;
  readonly #reconnectTimeoutMs: number;
  #recovering = false;
  readonly #rejoinDelayMs: number;
  readonly #startTimeoutMs: number;
  readonly #subscription: PlayerSubscription;

  constructor(options: DiscordAudioSessionOptions) {
    this.#connection = options.connection;
    this.#player = options.player;
    this.#ffmpegPath = options.ffmpegPath;
    this.#bitrateKbps = options.bitrateKbps;
    this.#logger = options.logger;
    this.#metrics = options.metrics;
    this.#onLost = options.onLost;
    this.#passthrough = options.passthrough;
    this.#reconnectTimeoutMs = options.reconnectTimeoutMs;
    this.#readyTimeoutMs = options.readyTimeoutMs;
    this.#rejoinDelayMs = options.rejoinDelayMs;
    this.#startTimeoutMs = options.startTimeoutMs;

    const subscription = this.#connection.subscribe(this.#player);
    if (subscription === undefined) {
      throw new VoiceConnectionError('Voice connection was destroyed');
    }
    this.#subscription = subscription;
    this.#connection.on('stateChange', this.#onConnectionState);
    this.#player.on('stateChange', this.#onPlayerState);
    this.#player.on('error', this.#onPlayerError);
  }

  destroy(): void {
    if (this.#lifetime.signal.aborted) return;
    this.#lifetime.abort(new VoiceConnectionError('Audio session destroyed'));
    this.#discardPreload();
    this.#connection.off('stateChange', this.#onConnectionState);
    this.#player.off('stateChange', this.#onPlayerState);
    this.#player.off('error', this.#onPlayerError);
    this.#player.stop(true);
    this.#subscription.unsubscribe();
    if (this.#connection.state.status !== VoiceConnectionStatus.Destroyed) {
      this.#connection.destroy();
    }
  }

  pause(): boolean {
    if (!this.#inProgress()) return false;
    this.#paused = true;
    this.#player.pause();
    return true;
  }

  async play(source: AudioSource, signal: AbortSignal, startMs = 0): Promise<void> {
    this.#lifetime.signal.throwIfAborted();
    if (this.#active !== undefined) throw new AudioStreamError('A track is already playing');
    if (signal.aborted) return;
    this.#paused = false;

    const stop = AbortSignal.any([signal, this.#lifetime.signal]);
    const { promise, reject, resolve } = Promise.withResolvers<undefined>();
    const finish = (): void => {
      resolve(undefined);
    };
    stop.addEventListener('abort', finish, { once: true });

    const startTimer = setTimeout(() => {
      reject(new AudioStreamError('Audio stream did not start'));
    }, this.#startTimeoutMs);

    let started = false;
    let pipeline = this.#takePreload(source, startMs);
    const preloaded = pipeline !== undefined;
    const requestedAt = performance.now();
    try {
      pipeline ??= this.#open(source, startMs);
      const { completion, passthrough, resource } = pipeline;
      completion.catch((error: unknown) => {
        if (!started) reject(error);
      });
      this.#active = {
        ended: () => {
          if (resource.playStream.readableEnded) completion.then(finish, reject);
          else reject(new AudioStreamError('Audio stream stalled'));
        },
        failed: (error) => {
          reject(new AudioStreamError('Audio playback failed', { cause: error }));
        },
        resource,
        started: () => {
          if (started) return;
          started = true;
          clearTimeout(startTimer);
          const startedInMs = Math.round(performance.now() - requestedAt);
          this.#logger.info(
            { passthrough, positionMs: startMs, preloaded, startMs: startedInMs },
            'audio started',
          );
          this.#metrics?.audioStarted(startedInMs, preloaded);
        },
        startMs,
      };
      this.#player.play(resource);
      await promise;
    } finally {
      clearTimeout(startTimer);
      stop.removeEventListener('abort', finish);
      this.#active = undefined;
      if (pipeline !== undefined) close(pipeline);
      const state = this.#player.state;
      if (state.status !== AudioPlayerStatus.Idle && state.resource === pipeline?.resource) {
        this.#player.stop(true);
      }
    }
  }

  preload(source: AudioSource, signal: AbortSignal): void {
    this.#discardPreload();
    if (this.#lifetime.signal.aborted || signal.aborted) return;
    let pipeline: Pipeline;
    try {
      pipeline = this.#open(source);
    } catch (error) {
      this.#logger.warn({ err: error }, 'track preload failed');
      return;
    }
    const onAbort = (): void => {
      if (this.#preload?.pipeline === pipeline) this.#discardPreload();
    };
    signal.addEventListener('abort', onAbort, { once: true });
    this.#preload = { onAbort, pipeline, signal };
    pipeline.completion.catch((error: unknown) => {
      if (this.#preload?.pipeline === pipeline) {
        this.#logger.warn({ err: error }, 'track preload failed');
      }
    });
  }

  resume(): boolean {
    if (!this.#inProgress()) return false;
    this.#paused = false;
    this.#player.unpause();
    return true;
  }

  #discardPreload(): void {
    const preload = this.#preload;
    if (preload === undefined) return;
    this.#preload = undefined;
    preload.signal.removeEventListener('abort', preload.onAbort);
    close(preload.pipeline);
  }

  #inProgress(): boolean {
    const state = this.#player.state;
    return (
      this.#active !== undefined &&
      state.status !== AudioPlayerStatus.Idle &&
      state.resource === this.#active.resource
    );
  }

  #lose(error: Error): void {
    if (this.#lifetime.signal.aborted) return;
    this.destroy();
    this.#onLost(error);
  }

  readonly #onConnectionState = (_: VoiceConnectionState, next: VoiceConnectionState): void => {
    if (next.status === VoiceConnectionStatus.Destroyed) {
      this.#lose(new VoiceConnectionError('Voice connection was destroyed'));
    } else if (next.status !== VoiceConnectionStatus.Ready && !this.#recovering) {
      void this.#recover();
    }
  };

  readonly #onPlayerError = (error: AudioPlayerError): void => {
    if (error.resource === this.#active?.resource) this.#active.failed(error);
    else this.#logger.warn({ err: error }, 'audio player error');
  };

  readonly #onPlayerState = (previous: AudioPlayerState, next: AudioPlayerState): void => {
    if (next.status === AudioPlayerStatus.Playing) {
      if (next.resource === this.#active?.resource) this.#active.started();
      if (this.#paused) this.#player.pause();
    }
    if (
      next.status === AudioPlayerStatus.Idle &&
      previous.status !== AudioPlayerStatus.Idle &&
      previous.resource === this.#active?.resource
    ) {
      this.#active.ended();
    }
  };

  #open(source: AudioSource, startMs = 0): Pipeline {
    const controller = new AbortController();
    const passthrough = this.#passthrough && source.opus === true;
    let input: Readable | undefined;
    try {
      input = source.open(controller.signal, startMs);
      const { completion, output } = encodeOggOpus(input, {
        bitrateKbps: this.#bitrateKbps,
        copy: passthrough,
        ffmpegPath: this.#ffmpegPath,
        signal: controller.signal,
        startMs,
      });
      const resource = createAudioResource(output, { inputType: StreamType.OggOpus });
      const pipeline: Pipeline = {
        completion,
        controller,
        failed: false,
        input,
        passthrough,
        resource,
        source,
      };
      completion.catch(() => {
        pipeline.failed = true;
      });
      return pipeline;
    } catch (error) {
      controller.abort();
      input?.destroy();
      throw error;
    }
  }

  /**
   * Brings the connection back to ready, or loses the session. After close
   * code 4014 only Discord can reconnect it (channel move); any other
   * disconnect, such as the gateway being unavailable, is retried with
   * `rejoin()`, waiting longer before each attempt.
   */
  async #recover(): Promise<void> {
    this.#recovering = true;
    const lifetime = this.#lifetime.signal;
    const within = (ms: number): AbortSignal =>
      AbortSignal.any([lifetime, AbortSignal.timeout(ms)]);
    let attempts = 0;
    try {
      for (;;) {
        const state = this.#connection.state;
        if (state.status === VoiceConnectionStatus.Ready) return;
        if (state.status !== VoiceConnectionStatus.Disconnected) {
          await waitForStatus(
            this.#connection,
            [VoiceConnectionStatus.Ready, VoiceConnectionStatus.Disconnected],
            within(this.#readyTimeoutMs),
          );
          continue;
        }
        if (++attempts > MAX_RECONNECT_ATTEMPTS) {
          throw new VoiceConnectionError('Voice connection did not recover');
        }
        if (
          state.reason === VoiceConnectionDisconnectReason.WebSocketClose &&
          state.closeCode === CLOSE_CODE_DISCONNECTED
        ) {
          await waitForStatus(
            this.#connection,
            [
              VoiceConnectionStatus.Signalling,
              VoiceConnectionStatus.Connecting,
              VoiceConnectionStatus.Ready,
            ],
            within(this.#reconnectTimeoutMs),
          );
        } else {
          await sleep(attempts * this.#rejoinDelayMs, undefined, { signal: lifetime });
          if (this.#connection.state.status === VoiceConnectionStatus.Disconnected) {
            this.#logger.warn({ attempt: attempts }, 'voice connection rejoining');
            this.#metrics?.voiceRejoining();
            this.#connection.rejoin();
          }
        }
      }
    } catch (error) {
      this.#lose(new VoiceConnectionError('Voice connection lost', { cause: error }));
    } finally {
      this.#recovering = false;
    }
  }

  /**
   * The preloaded pipeline when it is still usable for `source` from
   * `startMs`, which only the start is; any other is closed.
   */
  #takePreload(source: AudioSource, startMs: number): Pipeline | undefined {
    const preload = this.#preload;
    if (preload === undefined) return undefined;
    this.#preload = undefined;
    preload.signal.removeEventListener('abort', preload.onAbort);
    const { pipeline } = preload;
    if (
      startMs === 0 &&
      pipeline.source === source &&
      !pipeline.failed &&
      !pipeline.resource.ended
    ) {
      return pipeline;
    }
    close(pipeline);
    return undefined;
  }
}

/**
 * @discordjs/voice probes FFmpeg with a synchronous `ffmpeg -h` the first time
 * it builds an audio resource, which blocks the event loop for about 100 ms.
 * Building one at startup keeps that pause out of the first playback.
 */
export function prepareAudioResources(): void {
  createAudioResource(Readable.from([]), { inputType: StreamType.OggOpus }).playStream.destroy();
}

function close(pipeline: Pipeline): void {
  pipeline.controller.abort();
  pipeline.input.destroy();
}
