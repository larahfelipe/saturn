import { beforeEach, describe, expect, it } from 'vitest';

import { AudioSourceLoader } from '../../../../src/application/music/AudioSourceLoader.ts';
import { FakeResolver, RecordingLogger } from '../../../fixtures/fakes.ts';
import { makeEntry } from '../../../fixtures/tracks.ts';

describe(AudioSourceLoader, () => {
  const { signal } = new AbortController();
  let resolver: FakeResolver;
  let loader: AudioSourceLoader;

  beforeEach(() => {
    resolver = new FakeResolver();
    loader = new AudioSourceLoader(resolver, new RecordingLogger());
  });

  it('gives a source it already has without a lookup', async () => {
    const entry = makeEntry();

    await expect(loader.load(entry, signal)).resolves.toBe(entry.source);

    expect(resolver.calls).toEqual([]);
  });

  it('shares one lookup and completes the entry with it', async () => {
    const entry = makeEntry({ source: undefined });

    const [first, second] = await Promise.all([
      loader.load(entry, signal),
      loader.load(entry, signal),
    ]);

    expect(resolver.calls).toHaveLength(1);
    expect(second).toBe(first);
    expect(entry.source).toBe(first);
    expect(entry.track).toBe(resolver.calls[0]?.result.track);
  });

  it('looks a forgotten entry up again', async () => {
    const entry = makeEntry({ source: undefined });
    resolver.failWith = new Error('lookup failed');
    const failed = loader.load(entry, signal);
    await expect(failed).rejects.toThrow('lookup failed');
    resolver.failWith = undefined;
    await expect(loader.load(entry, signal)).rejects.toThrow('lookup failed');

    loader.forget(entry, failed);

    await expect(loader.load(entry, signal)).resolves.toBeDefined();
  });

  it('keeps a lookup that has replaced the forgotten one', async () => {
    const entry = makeEntry({ source: undefined });
    resolver.failWith = new Error('lookup failed');
    const failed = loader.load(entry, signal);
    await expect(failed).rejects.toThrow('lookup failed');
    loader.forget(entry, failed);
    const current = loader.load(entry, signal);

    loader.forget(entry, failed);

    expect(loader.load(entry, signal)).toBe(current);
    await expect(current).rejects.toThrow('lookup failed');
  });
});
