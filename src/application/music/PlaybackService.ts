import type { LoopMode } from '../../domain/music/LoopMode.ts';
import type { Track } from '../../domain/music/Track.ts';
import {
  NotInVoiceChannelError,
  QueuePositionError,
  RateLimitedError,
  RequestNotFoundError,
} from '../errors.ts';
import type { TrackAlternative, TrackSuggester } from '../ports/TrackResolver.ts';
import { RateLimiter } from '../RateLimiter.ts';
import type { GuildPlayer } from './GuildPlayer.ts';
import type { NowPlaying } from './NowPlaying.ts';
import type { PlayerRegistry } from './PlayerRegistry.ts';
import type {
  PlayResult,
  RadioRequest,
  ReplayRequest,
  ReplayResult,
  SwapRequest,
  SwapResult,
  Withdrawal,
} from './requests.ts';

export interface ListenerUpdate {
  readonly channelId: string;
  readonly guildId: string;
  readonly listeners: number;
}

export interface PlayCommand {
  readonly guildId: string;
  readonly next?: boolean;
  readonly query: string;
  readonly requestedBy: string;
  readonly voiceChannelId: string | undefined;
}

export const PLAY_RATE_LIMIT = { limit: 5, windowMs: 10_000 } as const;

export interface PlaybackServiceOptions {
  readonly playLimiter?: RateLimiter;
}

export interface RadioCommand extends Omit<RadioRequest, 'voiceChannelId'> {
  readonly guildId: string;
  readonly voiceChannelId: string | undefined;
}

export interface ReplayCommand extends Omit<ReplayRequest, 'voiceChannelId'> {
  readonly guildId: string;
  readonly voiceChannelId: string | undefined;
}

export interface Suggestions {
  /** Not playing or queued, best first. */
  readonly suggestions: readonly TrackAlternative[];
  readonly track: Track;
}

export const SUGGESTION_LIMIT = 5;

export interface SwapCommand extends SwapRequest {
  readonly guildId: string;
}

export class PlaybackService {
  readonly #playLimiter: RateLimiter;
  readonly #registry: PlayerRegistry;
  readonly #suggester: TrackSuggester;

  constructor(
    registry: PlayerRegistry,
    suggester: TrackSuggester,
    options: PlaybackServiceOptions = {},
  ) {
    this.#registry = registry;
    this.#suggester = suggester;
    this.#playLimiter = options.playLimiter ?? new RateLimiter(PLAY_RATE_LIMIT);
  }

  /**
   * Turns autoplay on or off for a listener; false when nothing plays.
   * Turning it on counts as a play request for the rate limit, since autoplay
   * asks YouTube for songs.
   */
  autoplay(
    guildId: string,
    voiceChannelId: string | undefined,
    enabled: boolean,
    userId: string,
  ): boolean {
    return (
      this.#control(guildId, voiceChannelId, (player) => {
        if (enabled && player.nowPlaying !== undefined) this.#limitPlay(userId);
        return player.setAutoplay(enabled, userId);
      }) ?? false
    );
  }

  clear(guildId: string, voiceChannelId: string | undefined): number {
    return this.#control(guildId, voiceChannelId, (player) => player.clear()) ?? 0;
  }

  loop(guildId: string, voiceChannelId: string | undefined, mode: LoopMode): boolean {
    return this.#control(guildId, voiceChannelId, (player) => player.setLoop(mode)) ?? false;
  }

  move(guildId: string, voiceChannelId: string | undefined, from: number, to: number): Track {
    return (
      this.#control(guildId, voiceChannelId, (player) => player.move(from, to)) ?? emptyQueue()
    );
  }

  nowPlaying(guildId: string): NowPlaying | undefined {
    return this.#registry.get(guildId)?.nowPlaying;
  }

  pause(guildId: string, voiceChannelId: string | undefined): boolean {
    return this.#control(guildId, voiceChannelId, (player) => player.pause()) ?? false;
  }

  async play(command: PlayCommand): Promise<PlayResult> {
    const { guildId, next = false, query, requestedBy, voiceChannelId } = command;
    if (voiceChannelId === undefined) throw new NotInVoiceChannelError();
    this.#limitPlay(requestedBy);
    return this.#registry.acquire(guildId).play({ next, query, requestedBy, voiceChannelId });
  }

  previous(guildId: string, voiceChannelId: string | undefined): boolean {
    return this.#control(guildId, voiceChannelId, (player) => player.previous()) ?? false;
  }

  remove(guildId: string, voiceChannelId: string | undefined, position: number): Track {
    return (
      this.#control(guildId, voiceChannelId, (player) => player.remove(position)) ?? emptyQueue()
    );
  }

  async replay(command: ReplayCommand): Promise<ReplayResult> {
    const { guildId, voiceChannelId, ...request } = command;
    if (voiceChannelId === undefined) throw new NotInVoiceChannelError();
    this.#limitPlay(request.requestedBy);
    return this.#registry.acquire(guildId).replay({ ...request, voiceChannelId });
  }

  resume(guildId: string, voiceChannelId: string | undefined): boolean {
    return this.#control(guildId, voiceChannelId, (player) => player.resume()) ?? false;
  }

  seek(guildId: string, voiceChannelId: string | undefined, positionMs: number): boolean {
    return this.#control(guildId, voiceChannelId, (player) => player.seek(positionMs)) ?? false;
  }

  shuffle(guildId: string, voiceChannelId: string | undefined): boolean {
    return this.#control(guildId, voiceChannelId, (player) => player.shuffle()) ?? false;
  }

  skip(guildId: string, voiceChannelId: string | undefined): boolean {
    return this.#control(guildId, voiceChannelId, (player) => player.skip()) ?? false;
  }

  skipTo(guildId: string, voiceChannelId: string | undefined, position: number): Track {
    return (
      this.#control(guildId, voiceChannelId, (player) => player.skipTo(position)) ?? emptyQueue()
    );
  }

  async startRadio(command: RadioCommand): Promise<Track> {
    const { guildId, voiceChannelId, ...request } = command;
    if (voiceChannelId === undefined) throw new NotInVoiceChannelError();
    this.#limitPlay(request.requestedBy);
    return this.#registry.acquire(guildId).startRadio({ ...request, voiceChannelId });
  }

  stop(guildId: string, voiceChannelId: string | undefined): boolean {
    return this.#control(guildId, voiceChannelId, (player) => player.stop()) ?? false;
  }

  /**
   * Songs like the current one, for a listener; `undefined` while idle.
   * Counts as a play request for the rate limit, since it asks YouTube.
   */
  async suggest(
    guildId: string,
    voiceChannelId: string | undefined,
    userId: string,
  ): Promise<Suggestions | undefined> {
    const player = this.#registry.get(guildId);
    const track = player?.nowPlaying?.track;
    if (player === undefined || track === undefined) return undefined;
    player.assertListener(voiceChannelId);
    this.#limitPlay(userId);
    const found = await this.#suggester.suggest(track);
    const taken = new Set([track, ...player.upcoming].map(({ url }) => url));
    const suggestions: TrackAlternative[] = [];
    for (const suggestion of found) {
      if (suggestions.length === SUGGESTION_LIMIT) break;
      if (taken.has(suggestion.url)) continue;
      taken.add(suggestion.url);
      suggestions.push(suggestion);
    }
    return { suggestions, track };
  }

  /** Counts as a play request for the rate limit, since it looks a video up. */
  async swap(command: SwapCommand): Promise<SwapResult> {
    const { guildId, ...request } = command;
    const player = this.#registry.get(guildId);
    if (player === undefined) throw new RequestNotFoundError();
    player.assertListener(request.voiceChannelId);
    this.#limitPlay(request.userId);
    return player.swap(request);
  }

  upcoming(guildId: string): readonly Track[] {
    return this.#registry.get(guildId)?.upcoming ?? [];
  }

  updateListeners(update: ListenerUpdate): void {
    this.#registry.get(update.guildId)?.updateListeners(update.channelId, update.listeners);
  }

  withdraw(
    guildId: string,
    voiceChannelId: string | undefined,
    requestId: string,
    userId: string,
  ): Withdrawal {
    const withdrawal = this.#control(guildId, voiceChannelId, (player) =>
      player.withdraw(requestId, userId),
    );
    if (withdrawal === undefined) throw new RequestNotFoundError();
    return withdrawal;
  }

  #control<T>(
    guildId: string,
    voiceChannelId: string | undefined,
    apply: (player: GuildPlayer) => T,
  ): T | undefined {
    const player = this.#registry.get(guildId);
    if (player === undefined) return undefined;
    player.assertListener(voiceChannelId);
    return apply(player);
  }

  #limitPlay(userId: string): void {
    const limit = this.#playLimiter.tryAcquire(userId);
    if (!limit.allowed) throw new RateLimitedError(limit.retryAfterMs);
  }
}

function emptyQueue(): never {
  throw new QueuePositionError(0);
}
