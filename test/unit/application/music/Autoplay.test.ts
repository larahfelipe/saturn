import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Autoplay } from '../../../../src/application/music/Autoplay.ts';
import type { AutoplayHost } from '../../../../src/application/music/Autoplay.ts';
import type { QueueEntry } from '../../../../src/application/music/QueueEntry.ts';
import type { TrackAlternative } from '../../../../src/application/ports/TrackResolver.ts';
import { TrackQueue } from '../../../../src/domain/music/TrackQueue.ts';
import { FakeResolver, RecordingLogger, trackUrl } from '../../../fixtures/fakes.ts';
import { makeEntry, makeTrack } from '../../../fixtures/tracks.ts';

function suggestion(id: string, durationMs = 200_000): TrackAlternative {
  return { artist: undefined, durationMs, title: `Like ${id}`, url: trackUrl(id) };
}

describe(Autoplay, () => {
  const seed = makeEntry({ track: makeTrack({ id: 'aaaaaaaaaaa' }) });
  let autoplay: Autoplay;
  let epoch: AbortController;
  let host: { -readonly [Key in keyof AutoplayHost]: AutoplayHost[Key] };
  let logger: RecordingLogger;
  let queue: TrackQueue<QueueEntry>;
  let resolver: FakeResolver;

  beforeEach(() => {
    epoch = new AbortController();
    host = {
      needsSongAfter: () => true,
      pickQueued: vi.fn(),
      recentTracks: () => [],
      serialize: (operation) => operation(),
    };
    logger = new RecordingLogger();
    queue = new TrackQueue();
    resolver = new FakeResolver();
    resolver.suggestions = [suggestion('bbbbbbbbbbb')];
    autoplay = new Autoplay({
      host,
      logger,
      queue,
      requestIds: () => 'request-1',
      resolver,
      suggester: resolver,
    });
  });

  function queuedIds(): string[] {
    return queue.snapshot().map(({ track }) => track.id);
  }

  it('queues a song as a request of the member who turned it on', async () => {
    autoplay.turnOn('fan');
    await autoplay.pickAfter(seed, epoch.signal);

    expect(queue.peek()).toMatchObject({
      autoplay: true,
      requestId: 'request-1',
      track: { id: 'bbbbbbbbbbb', requestedBy: 'fan' },
    });
    expect(host.pickQueued).toHaveBeenCalledOnce();
  });

  it('searches for nothing while off or without a song to go by', () => {
    expect(autoplay.pickAfter(seed, epoch.signal)).toBeUndefined();
    autoplay.turnOn('fan');
    expect(autoplay.pickAfter(undefined, epoch.signal)).toBeUndefined();

    expect(resolver.suggested).toEqual([]);
  });

  it('runs one search at a time, and one per song', async () => {
    autoplay.turnOn('fan');
    const search = autoplay.pickAfter(seed, epoch.signal);
    expect(autoplay.pickAfter(makeEntry(), epoch.signal)).toBeUndefined();
    await search;

    expect(autoplay.pickAfter(seed, epoch.signal)).toBeUndefined();
    expect(autoplay.pickAfter(makeEntry(), epoch.signal)).toBeDefined();
  });

  it('passes over live streams and songs that played lately', async () => {
    host.recentTracks = () => [makeTrack({ id: 'bbbbbbbbbbb' })];
    resolver.suggestions = [
      suggestion('aaaaaaaaaaa'),
      suggestion('bbbbbbbbbbb'),
      suggestion('ccccccccccc', 0),
      suggestion('ddddddddddd'),
    ];
    autoplay.turnOn('fan');
    await autoplay.pickAfter(seed, epoch.signal);

    expect(queuedIds()).toEqual(['ddddddddddd']);
  });

  it.each([
    [
      'the player no longer needs a song',
      () => {
        host.needsSongAfter = () => false;
      },
    ],
    [
      'autoplay was turned off',
      () => {
        autoplay.turnOff();
      },
    ],
    [
      'playback stopped',
      () => {
        epoch.abort();
      },
    ],
  ])('drops its pick when %s meanwhile', async (_, change) => {
    autoplay.turnOn('fan');
    const search = autoplay.pickAfter(seed, epoch.signal);
    change();
    await search;

    expect(queuedIds()).toEqual([]);
    expect(host.pickQueued).not.toHaveBeenCalled();
    expect(logger.at('warn')).toEqual([]);
  });

  it('logs a failed search and can search again', async () => {
    resolver.suggestFailWith = new Error('radio failed');
    autoplay.turnOn('fan');
    await autoplay.pickAfter(seed, epoch.signal);

    expect(logger.contextOf('warn', 'autoplay failed')).toEqual({
      err: resolver.suggestFailWith,
      trackId: 'aaaaaaaaaaa',
    });
    expect(autoplay.pickAfter(makeEntry(), epoch.signal)).toBeDefined();
  });

  it('takes its pick back out of the queue, and may pick again', async () => {
    autoplay.turnOn('fan');
    await autoplay.pickAfter(seed, epoch.signal);
    const requested = makeEntry();
    queue.enqueue(requested);

    autoplay.unqueuePick();

    expect(queue.snapshot()).toEqual([requested]);
    expect(autoplay.isOn).toBe(true);
    expect(autoplay.pickAfter(seed, epoch.signal)).toBeDefined();
  });

  it('leaves a pick alone once it started', async () => {
    autoplay.turnOn('fan');
    await autoplay.pickAfter(seed, epoch.signal);
    const pick = queue.peek();
    if (pick === undefined) throw new Error('nothing picked');
    autoplay.started(pick);

    autoplay.unqueuePick();

    expect(queue.peek()).toBe(pick);
  });

  it('takes its pick out of the queue when turned off', async () => {
    autoplay.turnOn('fan');
    await autoplay.pickAfter(seed, epoch.signal);

    autoplay.turnOff();

    expect(autoplay.isOn).toBe(false);
    expect(queue.isEmpty).toBe(true);
  });
});
