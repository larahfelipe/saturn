import { describe, expect, it } from 'vitest';

import { descriptionChapters } from '../../../../src/infrastructure/youtube/descriptionChapters.ts';

const HOUR_MS = 3_600_000;

describe(descriptionChapters, () => {
  it('reads the timestamped lines from the one at 0:00', () => {
    const description = [
      'Full album, recorded live.',
      'Best part at 12:30!',
      '',
      '0:00 Intro',
      '03:12 - Harbor Lights',
      '[7:05] Glass Tides',
      'Paper Moons (1:02:15)',
      '',
      'Thanks for listening',
    ].join('\n');

    expect(descriptionChapters(description, 2 * HOUR_MS)).toEqual([
      { startMs: 0, title: 'Intro' },
      { startMs: 192_000, title: 'Harbor Lights' },
      { startMs: 425_000, title: 'Glass Tides' },
      { startMs: 3_735_000, title: 'Paper Moons' },
    ]);
  });

  it('reads hours, ranges and Windows line breaks', () => {
    const description = '00:00:00 – 00:10:00 One\r\n0:10:00 - 0:20:00 Two\r\n1:00:00 Three';

    expect(descriptionChapters(description, 2 * HOUR_MS)).toEqual([
      { startMs: 0, title: 'One' },
      { startMs: 600_000, title: 'Two' },
      { startMs: HOUR_MS, title: 'Three' },
    ]);
  });

  it('keeps numbering and leaves a title empty when the line has none', () => {
    const description = '1. Opening 0:00\n0:30\n3. Closing • 1:00';

    expect(descriptionChapters(description, 120_000)).toEqual([
      { startMs: 0, title: '1. Opening' },
      { startMs: 30_000, title: '' },
      { startMs: 60_000, title: '3. Closing' },
    ]);
  });

  it('stops at a timestamp that goes back or past the end', () => {
    const ending = '0:00 A\n1:00 B\n2:00 C\n1:30 Not a chapter\n2:30 After it';
    const late = '0:00 A\n1:00 B\n2:00 C\n9:00 Past the end';

    expect(descriptionChapters(ending, 300_000)).toHaveLength(3);
    expect(descriptionChapters(late, 300_000)).toHaveLength(3);
  });

  it.each([
    ['fewer than three', '0:00 A\n1:00 B'],
    ['no start at 0:00', '0:05 A\n1:00 B\n2:00 C'],
    ['a chapter under 10 seconds', '0:00 A\n0:09 B\n2:00 C'],
    ['a last chapter under 10 seconds', '0:00 A\n1:00 B\n2:55 C'],
    ['invalid timestamps', '0:00 A\n1:75 B\n2:00 C'],
    ['no timestamps', 'Just a song'],
  ])('finds none with %s', (_, description) => {
    expect(descriptionChapters(description, 180_000)).toEqual([]);
  });

  it('finds none without a description or for a live stream', () => {
    expect(descriptionChapters(undefined, 180_000)).toEqual([]);
    expect(descriptionChapters('0:00 A\n1:00 B\n2:00 C', 0)).toEqual([]);
  });

  it('ignores digits that are not a timestamp', () => {
    const description = '0:00 A\n1:00 B\n2:00 C\nCall 555:1234 or visit at 10:00am';

    expect(descriptionChapters(description, 900_000)).toHaveLength(3);
  });
});
