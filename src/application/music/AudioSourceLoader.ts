import type { Logger } from '../ports/Logger.ts';
import type { AudioSource, TrackResolver } from '../ports/TrackResolver.ts';
import { millisecondsSince } from './millisecondsSince.ts';
import type { QueueEntry } from './QueueEntry.ts';

export class AudioSourceLoader {
  readonly #logger: Logger;
  readonly #lookups = new WeakMap<QueueEntry, Promise<AudioSource>>();
  readonly #resolver: TrackResolver;

  constructor(resolver: TrackResolver, logger: Logger) {
    this.#resolver = resolver;
    this.#logger = logger;
  }

  /** Lets `entry` be looked up again, unless another lookup has replaced `lookup`. */
  forget(entry: QueueEntry, lookup: Promise<AudioSource>): void {
    if (this.#lookups.get(entry) === lookup) this.#lookups.delete(entry);
  }

  /** The audio of `entry`, looking up a playlist's video the first time it is needed. */
  load(entry: QueueEntry, signal: AbortSignal): Promise<AudioSource> {
    if (entry.source !== undefined) return Promise.resolve(entry.source);
    let lookup = this.#lookups.get(entry);
    if (lookup === undefined) {
      lookup = this.#lookUp(entry, signal);
      lookup.catch(() => undefined);
      this.#lookups.set(entry, lookup);
    }
    return lookup;
  }

  async #lookUp(entry: QueueEntry, signal: AbortSignal): Promise<AudioSource> {
    const startedAt = performance.now();
    const { source, track } = await this.#resolver.resolve(
      { query: entry.track.url, requestedBy: entry.track.requestedBy },
      signal,
    );
    this.#logger.info(
      { lookupMs: millisecondsSince(startedAt), trackId: track.id },
      'track resolved',
    );
    entry.source = source;
    entry.track = track;
    return source;
  }
}
