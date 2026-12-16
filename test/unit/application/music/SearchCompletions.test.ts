import { beforeEach, describe, expect, it } from 'vitest';

import {
  COMPLETION_CACHE_SIZE,
  COMPLETION_CACHE_TTL_MS,
  COMPLETION_RATE_LIMIT,
  SearchCompletions,
} from '../../../../src/application/music/SearchCompletions.ts';
import type { QueryCompleter } from '../../../../src/application/ports/TrackResolver.ts';
import { RateLimiter } from '../../../../src/application/RateLimiter.ts';
import { RecordingLogger } from '../../../fixtures/fakes.ts';

class FakeCompleter implements QueryCompleter {
  readonly calls: { query: string; signal: AbortSignal }[] = [];
  failWith: Error | undefined;
  /** Leaves requests pending until their signal aborts. */
  hang = false;

  complete(query: string, signal: AbortSignal): Promise<readonly string[]> {
    this.calls.push({ query, signal });
    if (this.hang) {
      return new Promise((_, reject) => {
        signal.addEventListener('abort', () => {
          reject(signal.reason as Error);
        });
      });
    }
    if (this.failWith !== undefined) return Promise.reject(this.failWith);
    return Promise.resolve([`${query} lyrics`, `${query} live`]);
  }
}

describe(SearchCompletions, () => {
  let completer: FakeCompleter;
  let logger: RecordingLogger;
  let now: number;
  let completions: SearchCompletions;

  beforeEach(() => {
    completer = new FakeCompleter();
    logger = new RecordingLogger();
    now = 1_000_000;
    completions = new SearchCompletions({ completer, logger, now: () => now });
  });

  it('completes the text a member typed', async () => {
    await expect(completions.complete('queen', 'user-1')).resolves.toEqual([
      'queen lyrics',
      'queen live',
    ]);
    expect(completer.calls.map(({ query }) => query)).toEqual(['queen']);
  });

  it.each(['', ' '.repeat(3)])(
    'completes nothing for blank text (%j) without a request',
    async (text) => {
      await expect(completions.complete(text, 'user-1')).resolves.toEqual([]);
      expect(completer.calls).toHaveLength(0);
    },
  );

  it('asks once for text that differs only in case and spacing', async () => {
    const answers = await Promise.all([
      completions.complete('Daft  Punk', 'user-1'),
      completions.complete(' daft punk ', 'user-2'),
    ]);
    await completions.complete('DAFT PUNK', 'user-3');

    expect(answers[0]).toEqual(['daft punk lyrics', 'daft punk live']);
    expect(answers[1]).toBe(answers[0]);
    expect(completer.calls.map(({ query }) => query)).toEqual(['daft punk']);
  });

  it('asks again once the cached completions expire', async () => {
    await completions.complete('queen', 'user-1');
    now += COMPLETION_CACHE_TTL_MS;
    await completions.complete('queen', 'user-1');

    expect(completer.calls).toHaveLength(2);
  });

  it('forgets the least recently used text beyond the cache size', async () => {
    const limiter = new RateLimiter({ limit: Infinity, windowMs: 1 });
    completions = new SearchCompletions({ completer, limiter, logger, now: () => now });
    await completions.complete('kept', 'user-1');
    await completions.complete('dropped', 'user-1');
    await completions.complete('kept', 'user-1');
    for (let index = 1; index < COMPLETION_CACHE_SIZE; index++) {
      await completions.complete(`song ${index}`, 'user-1');
    }
    const asked = completer.calls.length;

    await completions.complete('kept', 'user-1');
    await completions.complete('dropped', 'user-1');

    expect(completer.calls.slice(asked).map(({ query }) => query)).toEqual(['dropped']);
  });

  it('completes nothing for a member typing too fast, but still answers from the cache', async () => {
    await completions.complete('cached', 'user-1');
    for (let index = 1; index < COMPLETION_RATE_LIMIT.limit; index++) {
      await completions.complete(`song ${index}`, 'user-1');
    }

    await expect(completions.complete('one more', 'user-1')).resolves.toEqual([]);
    await expect(completions.complete('cached', 'user-1')).resolves.toHaveLength(2);
    await expect(completions.complete('one more', 'user-2')).resolves.toHaveLength(2);
    expect(completer.calls).toHaveLength(COMPLETION_RATE_LIMIT.limit + 1);
  });

  it('completes nothing when the completer fails, logs it once and asks again next time', async () => {
    completer.failWith = new Error('upstream');

    const answers = await Promise.all([
      completions.complete('queen', 'user-1'),
      completions.complete('queen', 'user-2'),
    ]);
    completer.failWith = undefined;

    expect(answers).toEqual([[], []]);
    expect(logger.entries.filter(({ message }) => message === 'search completion failed')).toEqual([
      expect.objectContaining({ context: { err: new Error('upstream') }, level: 'warn' }),
    ]);
    await expect(completions.complete('queen', 'user-1')).resolves.toHaveLength(2);
    expect(completer.calls).toHaveLength(2);
  });

  it('gives up on a completion that exceeds the deadline', async () => {
    completions = new SearchCompletions({ completer, logger, timeoutMs: 10 });
    completer.hang = true;

    await expect(completions.complete('queen', 'user-1')).resolves.toEqual([]);
    expect(completer.calls[0]?.signal.aborted).toBe(true);
  });
});
