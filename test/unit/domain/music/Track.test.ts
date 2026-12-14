import { describe, expect, it } from 'vitest';

import { InvalidTrackError } from '../../../../src/domain/music/errors.ts';
import { chapterAt, createTrack } from '../../../../src/domain/music/Track.ts';
import type { Track, TrackChapter } from '../../../../src/domain/music/Track.ts';

const VALID: Track = {
  artist: { name: 'Rick Astley', url: 'https://www.youtube.com/@RickAstleyYT' },
  artworkUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
  chapters: [],
  durationMs: 213_000,
  id: 'dQw4w9WgXcQ',
  requestedBy: '100000000000000001',
  title: '  Never Gonna Give You Up  ',
  url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
};

describe(createTrack, () => {
  it('creates a frozen track with a trimmed title', () => {
    const track = createTrack(VALID);

    expect(track.title).toBe('Never Gonna Give You Up');
    expect(Object.isFrozen(track)).toBe(true);
  });

  it('accepts a missing artwork and a zero duration', () => {
    const track = createTrack({ ...VALID, artworkUrl: undefined, durationMs: 0 });

    expect(track.artworkUrl).toBeUndefined();
    expect(track.durationMs).toBe(0);
  });

  it('trims the artist name and accepts an artist without a link', () => {
    const track = createTrack({ ...VALID, artist: { name: ' Rick Astley ', url: undefined } });

    expect(track.artist).toEqual({ name: 'Rick Astley', url: undefined });
    expect(Object.isFrozen(track.artist)).toBe(true);
    expect(createTrack({ ...VALID, artist: undefined }).artist).toBeUndefined();
  });

  it('keeps frozen chapters with trimmed titles', () => {
    const track = createTrack({
      ...VALID,
      chapters: [
        { startMs: 0, title: ' Intro ' },
        { startMs: 60_000, title: '' },
      ],
    });

    expect(track.chapters).toEqual([
      { startMs: 0, title: 'Intro' },
      { startMs: 60_000, title: '' },
    ]);
    expect(Object.isFrozen(track.chapters)).toBe(true);
    expect(Object.isFrozen(track.chapters[0])).toBe(true);
  });

  it.each([
    ['id', { id: '' }],
    ['title', { title: ' '.repeat(3) }],
    ['url', { url: 'not a url' }],
    ['artworkUrl', { artworkUrl: 'nope' }],
    ['durationMs', { durationMs: -1 }],
    ['durationMs', { durationMs: 1.5 }],
    ['durationMs', { durationMs: NaN }],
    ['requestedBy', { requestedBy: '' }],
    ['artist', { artist: { name: ' ', url: undefined } }],
    ['artist', { artist: { name: 'Rick Astley', url: 'nope' } }],
    ['chapters', { chapters: [{ startMs: 1000, title: 'Late start' }] }],
    [
      'chapters',
      {
        chapters: [
          { startMs: 0, title: 'A' },
          { startMs: 0, title: 'B' },
        ],
      },
    ],
    [
      'chapters',
      {
        chapters: [
          { startMs: 0, title: 'A' },
          { startMs: 213_000, title: 'End' },
        ],
      },
    ],
    [
      'chapters',
      {
        chapters: [
          { startMs: 0, title: 'A' },
          { startMs: 1.5, title: 'B' },
        ],
      },
    ],
    ['chapters', { chapters: [{ startMs: 0, title: 'Live' }], durationMs: 0 }],
  ] satisfies [string, Partial<Track>][])('rejects an invalid %s', (field, override) => {
    expect(() => createTrack({ ...VALID, ...override })).toThrow(new InvalidTrackError(field));
  });
});

describe(chapterAt, () => {
  const chapters: TrackChapter[] = [
    { startMs: 0, title: 'A' },
    { startMs: 60_000, title: 'B' },
    { startMs: 120_000, title: 'C' },
  ];

  it.each([
    [0, 0],
    [59_999, 0],
    [60_000, 1],
    [500_000, 2],
  ])('finds the chapter playing at %i ms', (positionMs, index) => {
    expect(chapterAt(chapters, positionMs)).toBe(index);
  });

  it('finds none without chapters', () => {
    expect(chapterAt([], 1000)).toBe(-1);
  });
});
