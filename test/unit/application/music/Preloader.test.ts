import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AudioSourceLoader } from '../../../../src/application/music/AudioSourceLoader.ts';
import { Preloader } from '../../../../src/application/music/Preloader.ts';
import { FakeAudioSession, FakeResolver, flush, RecordingLogger } from '../../../fixtures/fakes.ts';
import { makeEntry, makeTrack } from '../../../fixtures/tracks.ts';

const LEAD_MS = 15_000;

describe(Preloader, () => {
  let epoch: AbortController;
  let onDue: ReturnType<typeof vi.fn<() => void>>;
  let preloader: Preloader;
  let resolver: FakeResolver;
  let session: FakeAudioSession;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    epoch = new AbortController();
    onDue = vi.fn<() => void>();
    resolver = new FakeResolver();
    session = new FakeAudioSession();
    preloader = new Preloader({
      leadMs: LEAD_MS,
      loader: new AudioSourceLoader(resolver, new RecordingLogger()),
      onDue,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('window', () => {
    const track = makeTrack({ durationMs: 60_000 });

    it('opens the lead time before the track ends, however long it was paused', () => {
      preloader.watch(session, track);
      session.elapsedMs = 40_000;
      vi.advanceTimersByTime(45_000);
      expect(preloader.isDue).toBe(false);

      session.elapsedMs = 45_000;
      vi.advanceTimersByTime(5000);

      expect(preloader.isDue).toBe(true);
      expect(onDue).toHaveBeenCalledOnce();
    });

    it('opens at once for a track shorter than the lead time', () => {
      preloader.watch(session, makeTrack({ durationMs: 10_000 }));

      expect(onDue).toHaveBeenCalledOnce();
    });

    it('never opens for a live stream', () => {
      preloader.watch(session, makeTrack({ durationMs: 0 }));

      expect(vi.getTimerCount()).toBe(0);
      expect(preloader.isDue).toBe(false);
    });

    it('does not open once closed', () => {
      preloader.watch(session, track);
      preloader.closeWindow();
      session.elapsedMs = 60_000;
      vi.advanceTimersByTime(60_000);

      expect(onDue).not.toHaveBeenCalled();
    });

    it('is no longer due once closed', () => {
      preloader.watch(session, makeTrack({ durationMs: 10_000 }));
      preloader.closeWindow();

      expect(preloader.isDue).toBe(false);
    });
  });

  describe('preload', () => {
    it('keeps the preload of the same entry', () => {
      const next = makeEntry();
      preloader.prepare(session, next, epoch.signal);
      preloader.prepare(session, next, epoch.signal);

      expect(session.preloads).toHaveLength(1);
      expect(session.preloaded).toBe(next.source);
    });

    it('releases the preload when something else, or nothing, plays next', () => {
      const [first, second] = [makeEntry(), makeEntry()];
      preloader.prepare(session, first, epoch.signal);
      preloader.prepare(session, second, epoch.signal);
      expect(session.preloads[0]?.signal.aborted).toBe(true);
      expect(session.preloaded).toBe(second.source);

      preloader.prepare(session, undefined, epoch.signal);

      expect(session.preloaded).toBeUndefined();
    });

    it('leaves the preload of the entry that starts to the session', () => {
      const next = makeEntry();
      preloader.prepare(session, next, epoch.signal);

      preloader.release(next);

      expect(session.preloaded).toBe(next.source);
    });

    it('releases the preload when another entry starts, or playback stops', () => {
      preloader.prepare(session, makeEntry(), epoch.signal);
      preloader.release(makeEntry());
      expect(session.preloaded).toBeUndefined();

      preloader.prepare(session, makeEntry(), epoch.signal);
      epoch.abort();
      expect(session.preloaded).toBeUndefined();
    });

    it('looks up an entry without a source first', async () => {
      const next = makeEntry({ source: undefined });
      preloader.prepare(session, next, epoch.signal);
      expect(session.preloads).toEqual([]);

      await flush();

      expect(session.preloaded).toBe(resolver.calls[0]?.result.source);
    });

    it('drops a lookup that finishes after its preload was released', async () => {
      preloader.prepare(session, makeEntry({ source: undefined }), epoch.signal);
      preloader.release();

      await flush();

      expect(session.preloads).toEqual([]);
    });

    it('looks an entry up again after a failed preload', async () => {
      const next = makeEntry({ source: undefined });
      resolver.failWith = new Error('lookup failed');
      preloader.prepare(session, next, epoch.signal);
      await flush();
      resolver.failWith = undefined;
      preloader.release();

      preloader.prepare(session, next, epoch.signal);
      await flush();

      expect(session.preloaded).toBe(next.source);
      expect(resolver.calls).toHaveLength(2);
    });
  });
});
