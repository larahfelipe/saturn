import { describe, expect, it } from 'vitest';

import {
  alternativeOption,
  trackOption,
} from '../../../../../src/infrastructure/discord/views/selectOptions.ts';
import { makeTrack } from '../../../../fixtures/tracks.ts';

describe(alternativeOption, () => {
  it('shows the title, then the artist and length', () => {
    expect(
      alternativeOption({
        artist: 'Rick Astley',
        durationMs: 213_000,
        title: 'Never Gonna Give You Up',
        url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      }),
    ).toEqual({
      description: 'Rick Astley · 3:33',
      label: 'Never Gonna Give You Up',
      value: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    });
  });

  it('marks a live stream and goes without an unknown artist', () => {
    expect(
      alternativeOption({ artist: undefined, durationMs: 0, title: 'Radio', url: 'https://a.b/c' }),
    ).toMatchObject({ description: 'Live', label: 'Radio' });
  });

  it('shortens long text without splitting a character', () => {
    const { description = '', label } = alternativeOption({
      artist: 'A'.repeat(120),
      durationMs: 1000,
      title: `${'T'.repeat(98)}🎵🎵`,
      url: 'https://a.b/c',
    });

    expect(label).toBe(`${'T'.repeat(98)}…`);
    expect(description).toBe(`${'A'.repeat(99)}…`);
  });
});

describe(trackOption, () => {
  it('describes a track like a search result', () => {
    const track = makeTrack({ durationMs: 61_000, title: 'Neon Harbor' });

    expect(trackOption(track)).toEqual({
      description: 'Rick Astley · 1:01',
      label: 'Neon Harbor',
      value: track.url,
    });
  });
});
