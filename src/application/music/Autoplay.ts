import type { Track } from '../../domain/music/Track.ts';
import type { TrackQueue } from '../../domain/music/TrackQueue.ts';
import type { Logger } from '../ports/Logger.ts';
import type { TrackResolver, TrackSuggester } from '../ports/TrackResolver.ts';
import { firstNewSong } from './firstNewSong.ts';
import { millisecondsSince } from './millisecondsSince.ts';
import type { QueueEntry } from './QueueEntry.ts';
import { untilAborted } from './untilAborted.ts';

/** What autoplay needs of the player it picks songs for. */
export interface AutoplayHost {
  /** Whether nothing is queued, and `seed` plays or the player waits after it. */
  needsSongAfter(seed: QueueEntry): boolean;
  /** Plays the queued pick at once if the player waits for it. */
  pickQueued(): void;
  /** The songs a pick must not repeat: those played lately, playing and queued. */
  recentTracks(): readonly Track[];
  /** Runs `operation` in turn with the player's requests. */
  serialize(operation: () => Promise<void>): Promise<void>;
}

export interface AutoplayOptions {
  readonly host: AutoplayHost;
  readonly logger: Logger;
  readonly queue: TrackQueue<QueueEntry>;
  readonly requestIds: () => string;
  readonly resolver: TrackResolver;
  readonly suggester: TrackSuggester;
}

export class Autoplay {
  get isOn(): boolean {
    return this.#userId !== undefined;
  }

  readonly #host: AutoplayHost;
  readonly #logger: Logger;
  /** The song autoplay queued, until it starts. */
  #pick: QueueEntry | undefined;
  readonly #queue: TrackQueue<QueueEntry>;
  readonly #requestIds: () => string;
  readonly #resolver: TrackResolver;
  /** Whether a search is running; there is one at a time. */
  #searching = false;
  /** The song autoplay last picked a song after; it picks once per song. */
  #seed: QueueEntry | undefined;
  readonly #suggester: TrackSuggester;
  /** The member who turned autoplay on, while it is on. */
  #userId: string | undefined;

  constructor(options: AutoplayOptions) {
    this.#host = options.host;
    this.#logger = options.logger;
    this.#queue = options.queue;
    this.#requestIds = options.requestIds;
    this.#resolver = options.resolver;
    this.#suggester = options.suggester;
  }

  /**
   * Queues a song like `seed`, as a request of the member who turned autoplay
   * on. Undefined when there is nothing to search for: autoplay is off, a
   * search is running, or it already picked after `seed`.
   */
  pickAfter(seed: QueueEntry | undefined, epoch: AbortSignal): Promise<void> | undefined {
    const requestedBy = this.#userId;
    if (requestedBy === undefined || seed === undefined || this.#searching || seed === this.#seed) {
      return undefined;
    }
    this.#seed = seed;
    this.#searching = true;
    return this.#search(seed, requestedBy, epoch)
      .catch((error: unknown) => {
        if (!epoch.aborted) {
          this.#logger.warn({ err: error, trackId: seed.track.id }, 'autoplay failed');
        }
      })
      .finally(() => {
        this.#searching = false;
      });
  }

  /** Notes that `entry` starts playing, so a pick is no longer taken out of the queue. */
  started(entry: QueueEntry): void {
    if (entry === this.#pick) this.#pick = undefined;
  }

  turnOff(): void {
    this.#userId = undefined;
    this.#seed = undefined;
    this.unqueuePick();
  }

  turnOn(userId: string): void {
    this.#userId = userId;
  }

  /** Takes the pick out of the queue, so a member's songs play first, and lets autoplay pick again. */
  unqueuePick(): void {
    const pick = this.#pick;
    if (pick === undefined) return;
    this.#pick = undefined;
    const position = this.#queue.snapshot().indexOf(pick) + 1;
    if (position === 0) return;
    this.#queue.remove(position);
    this.#seed = undefined;
  }

  async #search(seed: QueueEntry, requestedBy: string, epoch: AbortSignal): Promise<void> {
    const startedAt = performance.now();
    const suggestions = await untilAborted(this.#suggester.suggest(seed.track), epoch);
    const suggestion = firstNewSong(suggestions, [seed.track, ...this.#host.recentTracks()]);
    if (suggestion === undefined) {
      this.#logger.info(
        { suggestions: suggestions.length, trackId: seed.track.id },
        'autoplay found nothing',
      );
      return;
    }
    const resolution = this.#resolver.resolve({ query: suggestion.url, requestedBy }, epoch);
    resolution.catch(() => undefined);
    await this.#host.serialize(async () => {
      const { source, track } = await resolution;
      epoch.throwIfAborted();
      if (!this.isOn || !this.#host.needsSongAfter(seed)) return;
      const pick: QueueEntry = { autoplay: true, requestId: this.#requestIds(), source, track };
      this.#queue.enqueue(pick);
      this.#pick = pick;
      this.#logger.info(
        { lookupMs: millisecondsSince(startedAt), seedId: seed.track.id, trackId: track.id },
        'autoplay picked',
      );
      this.#host.pickQueued();
    });
  }
}
