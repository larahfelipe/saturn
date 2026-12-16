import { YtdlError } from '@distube/ytdl-core';

import type { YouTubeClient } from './YouTubeTrackResolver.ts';

/** What requests to YouTube report for metrics. */
export interface YouTubeMetrics {
  /**
   * A request ended `ms` after it was sent: `ok`, `timeout`, `cancelled`, or
   * ytdl-core's error code in lower case, e.g. `bot_check` or `private`.
   */
  youtubeRequest(operation: YouTubeOperation, outcome: string, ms: number): void;
}

export type YouTubeOperation = 'info' | 'playlist' | 'related' | 'search' | 'suggestions';

/**
 * `client`, reporting how each request to YouTube went. Audio streams are not
 * measured here: the audio session reports how long each took to start.
 */
export function measureYouTubeClient(
  client: YouTubeClient,
  metrics: YouTubeMetrics,
): YouTubeClient {
  const measure = async <T>(
    operation: YouTubeOperation,
    signal: AbortSignal | undefined,
    send: () => Promise<T>,
  ): Promise<T> => {
    const startedAt = performance.now();
    try {
      const result = await send();
      metrics.youtubeRequest(operation, 'ok', performance.now() - startedAt);
      return result;
    } catch (error) {
      metrics.youtubeRequest(operation, outcomeOf(error, signal), performance.now() - startedAt);
      throw error;
    }
  };
  return {
    download: (video, options) => client.download(video, options),
    getInfo: (video, options) =>
      measure('info', options?.signal, () => client.getInfo(video, options)),
    getPlaylist: (playlist, options) =>
      measure('playlist', options?.signal, () => client.getPlaylist(playlist, options)),
    getRelated: (video, options) =>
      measure('related', options?.signal, () => client.getRelated(video, options)),
    getSuggestions: (query, options) =>
      measure('suggestions', options?.signal, () => client.getSuggestions(query, options)),
    search: (query, options) =>
      measure('search', options.signal, () => client.search(query, options)),
  };
}

function outcomeOf(error: unknown, signal: AbortSignal | undefined): string {
  if (signal?.aborted === true) {
    const reason: unknown = signal.reason;
    return reason instanceof DOMException && reason.name === 'TimeoutError'
      ? 'timeout'
      : 'cancelled';
  }
  return YtdlError.is(error) ? error.code.toLowerCase() : 'error';
}
