import type { Logger } from '../ports/Logger.ts';
import type { QueryCompleter } from '../ports/TrackResolver.ts';
import { RateLimiter } from '../RateLimiter.ts';

/** Per member: enough to type a song's name a letter at a time. Cached text is free. */
export const COMPLETION_RATE_LIMIT = { limit: 20, windowMs: 10_000 } as const;

/** Discord drops an answer to autocomplete after 3 s. */
export const COMPLETION_TIMEOUT_MS = 2000;

export const COMPLETION_CACHE_SIZE = 1000;

export const COMPLETION_CACHE_TTL_MS = 10 * 60_000;

export interface SearchCompletionsOptions {
  readonly completer: QueryCompleter;
  readonly limiter?: RateLimiter;
  readonly logger: Logger;
  readonly now?: () => number;
  readonly timeoutMs?: number;
}

interface CacheEntry {
  readonly completions: Promise<readonly string[]>;
  readonly expiresAt: number;
}

export class SearchCompletions {
  readonly #cache = new Map<string, CacheEntry>();
  readonly #completer: QueryCompleter;
  readonly #limiter: RateLimiter;
  readonly #logger: Logger;
  readonly #now: () => number;
  readonly #timeoutMs: number;

  constructor(options: SearchCompletionsOptions) {
    this.#completer = options.completer;
    this.#logger = options.logger;
    this.#now = options.now ?? Date.now;
    this.#limiter =
      options.limiter ?? new RateLimiter({ ...COMPLETION_RATE_LIMIT, now: this.#now });
    this.#timeoutMs = options.timeoutMs ?? COMPLETION_TIMEOUT_MS;
  }

  /**
   * What a member may be searching for, having typed `query`. None for blank
   * text, for a member typing too fast, or when the completer fails. Members
   * typing the same text, whatever its case and spacing, share one request.
   */
  async complete(query: string, userId: string): Promise<readonly string[]> {
    const key = query.trim().replaceAll(/\s+/gu, ' ').toLowerCase();
    if (key.length === 0) return [];
    const entry = this.#cached(key) ?? this.#request(key, userId);
    if (entry === undefined) return [];
    try {
      return await entry.completions;
    } catch (error) {
      if (this.#cache.get(key) === entry) {
        this.#cache.delete(key);
        this.#logger.warn({ err: error }, 'search completion failed');
      }
      return [];
    }
  }

  #cached(key: string): CacheEntry | undefined {
    const entry = this.#cache.get(key);
    if (entry === undefined) return undefined;
    this.#cache.delete(key);
    if (entry.expiresAt <= this.#now()) return undefined;
    this.#cache.set(key, entry);
    return entry;
  }

  #request(key: string, userId: string): CacheEntry | undefined {
    if (!this.#limiter.tryAcquire(userId).allowed) return undefined;
    const entry: CacheEntry = {
      completions: this.#completer.complete(key, AbortSignal.timeout(this.#timeoutMs)),
      expiresAt: this.#now() + COMPLETION_CACHE_TTL_MS,
    };
    this.#cache.set(key, entry);
    const [oldest] = this.#cache.keys();
    if (oldest !== undefined && this.#cache.size > COMPLETION_CACHE_SIZE)
      this.#cache.delete(oldest);
    return entry;
  }
}
