import { describe, expect, it } from 'vitest';

import {
  chapterChoices,
  queryChoices,
  queuedSongChoices,
} from '../../../../../src/infrastructure/discord/commands/autocompleteChoices.ts';
import { makeTrack } from '../../../../fixtures/tracks.ts';

function choice(value: string): { name: string; value: string } {
  return { name: value, value };
}

describe(queryChoices, () => {
  it('offers the text as typed first, then each completion once, whatever its case', () => {
    expect(queryChoices('Queen', ['queen', 'queen bohemian rhapsody', 'QUEEN'])).toEqual([
      choice('Queen'),
      choice('queen bohemian rhapsody'),
    ]);
  });

  it('offers only completions for blank text', () => {
    expect(queryChoices('', ['a', 'b'])).toEqual([choice('a'), choice('b')]);
  });

  it('leaves out text too long for a choice instead of cutting it', () => {
    const long = 'x'.repeat(101);

    expect(queryChoices(long, ['y'.repeat(100), long])).toEqual([choice('y'.repeat(100))]);
  });

  it('offers at most 25 choices', () => {
    const completions = Array.from({ length: 30 }, (_, index) => `song ${index}`);

    expect(queryChoices('song', completions)).toHaveLength(25);
  });
});

describe(chapterChoices, () => {
  it('offers every chapter as its time and title for blank text', () => {
    const chapters = [
      { startMs: 0, title: '' },
      { startMs: 3_723_000, title: 'Finale' },
    ];

    expect(chapterChoices(chapters, ' ')).toEqual([
      { name: '0:00', value: '0:00' },
      { name: '1:02:03 · Finale', value: '1:02:03' },
    ]);
  });

  it('matches the title whatever its case, or the start of the time', () => {
    const chapters = [
      { startMs: 0, title: 'Intro' },
      { startMs: 61_000, title: 'Verse' },
      { startMs: 125_000, title: 'Bridge to the INTRO' },
    ];

    expect(chapterChoices(chapters, 'intro').map(({ value }) => value)).toEqual(['0:00', '2:05']);
    expect(chapterChoices(chapters, '1:').map(({ value }) => value)).toEqual(['1:01']);
  });

  it('cuts a long title and offers at most 25 chapters', () => {
    const chapters = Array.from({ length: 30 }, (_, index) => ({
      startMs: index * 60_000,
      title: 'x'.repeat(120),
    }));

    const choices = chapterChoices(chapters, '');

    expect(choices).toHaveLength(25);
    expect(choices[0]?.name).toHaveLength(100);
    expect(choices[0]?.name.endsWith('x…')).toBe(true);
  });

  it('cuts a long title without splitting an emoji', () => {
    const [choice] = chapterChoices([{ startMs: 0, title: `${'x'.repeat(91)}🎵 and more` }], '');

    expect(choice?.name).toBe(`0:00 · ${'x'.repeat(91)}…`);
    expect(choice?.name.isWellFormed()).toBe(true);
  });
});

describe(queuedSongChoices, () => {
  it('names each song with its position and artist', () => {
    const upcoming = [
      makeTrack({ title: 'Neon Harbor', url: 'https://youtu.be/a' }),
      makeTrack({ artist: undefined, title: 'Glass Tides', url: 'https://youtu.be/b' }),
    ];

    expect(queuedSongChoices(upcoming, '')).toEqual([
      { name: '1. Neon Harbor · Rick Astley', value: '1 https://youtu.be/a' },
      { name: '2. Glass Tides', value: '2 https://youtu.be/b' },
    ]);
  });

  it('stays within the choices Discord accepts', () => {
    const upcoming = [
      makeTrack({ url: `https://youtu.be/${'x'.repeat(100)}` }),
      ...Array.from({ length: 30 }, () => makeTrack({ title: 'x'.repeat(120) })),
    ];

    const choices = queuedSongChoices(upcoming, '');

    expect(choices).toHaveLength(25);
    expect(choices[0]?.value).toMatch(/^2 /);
    expect(choices[0]?.name).toHaveLength(100);
  });
});
