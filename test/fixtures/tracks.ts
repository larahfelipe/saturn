import { PassThrough } from 'node:stream';

import type { NowPlaying } from '../../src/application/music/NowPlaying.ts';
import type { QueueEntry } from '../../src/application/music/QueueEntry.ts';
import { createTrack } from '../../src/domain/music/Track.ts';
import type { Track } from '../../src/domain/music/Track.ts';

export function makeEntry(overrides: Partial<QueueEntry> = {}): QueueEntry {
  return {
    requestId: 'request',
    source: { open: () => new PassThrough() },
    track: makeTrack(),
    ...overrides,
  };
}

export function makeNowPlaying(overrides: Partial<NowPlaying> = {}): NowPlaying {
  return {
    autoplay: false,
    autoplayed: false,
    channelId: '223456789012345678',
    elapsedMs: 0,
    hasPrevious: false,
    loop: 'off',
    paused: false,
    track: makeTrack({ id: 'aaaaaaaaaaa' }),
    ...overrides,
  };
}

export function makeTrack(overrides: Partial<Track> = {}): Track {
  const id = overrides.id ?? 'dQw4w9WgXcQ';
  return createTrack({
    artist: { name: 'Rick Astley', url: 'https://www.youtube.com/@RickAstleyYT' },
    artworkUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    chapters: [],
    durationMs: 213_000,
    id,
    requestedBy: '100000000000000001',
    title: `Track ${id}`,
    url: `https://www.youtube.com/watch?v=${id}`,
    ...overrides,
  });
}
