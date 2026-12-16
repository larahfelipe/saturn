import { SearchType, YtdlError, YtdlErrorCode } from '@distube/ytdl-core';
import { beforeEach, describe, expect, it } from 'vitest';

import { measureYouTubeClient } from '../../../../src/infrastructure/youtube/measureYouTubeClient.ts';
import type {
  YouTubeMetrics,
  YouTubeOperation,
} from '../../../../src/infrastructure/youtube/measureYouTubeClient.ts';
import type { YouTubeClient } from '../../../../src/infrastructure/youtube/YouTubeTrackResolver.ts';
import { FakeYouTubeClient, makeVideoInfo } from '../../../fixtures/youtube.ts';

interface Request {
  readonly ms: number;
  readonly operation: YouTubeOperation;
  readonly outcome: string;
}

class RecordingMetrics implements YouTubeMetrics {
  readonly requests: Request[] = [];

  youtubeRequest(operation: YouTubeOperation, outcome: string, ms: number): void {
    this.requests.push({ ms, operation, outcome });
  }
}

describe(measureYouTubeClient, () => {
  let client: FakeYouTubeClient;
  let metrics: RecordingMetrics;
  let measured: YouTubeClient;

  beforeEach(() => {
    client = new FakeYouTubeClient();
    metrics = new RecordingMetrics();
    measured = measureYouTubeClient(client, metrics);
  });

  it('passes each request through and reports it by operation', async () => {
    const signal = new AbortController().signal;

    await measured.getInfo('aaaaaaaaaaa', { signal });
    await measured.getPlaylist('PL1', { signal }).catch(() => undefined);
    await measured.getRelated('aaaaaaaaaaa', { signal });
    await measured.getSuggestions('lofi', { signal });
    await measured.search('lofi', { signal, type: SearchType.Video });

    expect(client.infoCalls).toEqual([{ options: { signal }, video: 'aaaaaaaaaaa' }]);
    expect(client.searchCalls).toEqual([
      { options: { signal, type: SearchType.Video }, query: 'lofi' },
    ]);
    expect(metrics.requests.map(({ operation, outcome }) => [operation, outcome])).toEqual([
      ['info', 'ok'],
      ['playlist', 'error'],
      ['related', 'ok'],
      ['suggestions', 'ok'],
      ['search', 'ok'],
    ]);
    for (const { ms } of metrics.requests) expect(ms).toBeGreaterThanOrEqual(0);
  });

  it('reports what YouTube refused with, and rethrows it', async () => {
    const refusal = new YtdlError(YtdlErrorCode.BOT_CHECK, 'sign in');
    client.getInfoImpl = () => Promise.reject(refusal);

    await expect(measured.getInfo('aaaaaaaaaaa')).rejects.toBe(refusal);

    expect(metrics.requests).toMatchObject([{ operation: 'info', outcome: 'bot_check' }]);
  });

  it('tells a timed-out request from a cancelled one', async () => {
    const timedOut = AbortSignal.abort(new DOMException('slow', 'TimeoutError'));
    const cancelled = AbortSignal.abort();
    client.searchImpl = () => Promise.reject(new Error('aborted'));

    await expect(
      measured.search('lofi', { signal: timedOut, type: SearchType.Video }),
    ).rejects.toThrow('aborted');
    await expect(
      measured.search('lofi', { signal: cancelled, type: SearchType.Video }),
    ).rejects.toThrow('aborted');

    expect(metrics.requests).toMatchObject([
      { operation: 'search', outcome: 'timeout' },
      { operation: 'search', outcome: 'cancelled' },
    ]);
  });

  it('does not measure audio streams', () => {
    measured.download(makeVideoInfo());

    expect(client.downloads).toHaveLength(1);
    expect(metrics.requests).toEqual([]);
  });
});
