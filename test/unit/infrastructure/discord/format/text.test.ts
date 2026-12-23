import { describe, expect, it } from 'vitest';

import { plural, truncate } from '../../../../../src/infrastructure/discord/format/text.ts';

describe(plural, () => {
  it('counts one thing in the singular and any other number in the plural', () => {
    expect(plural(1, 'song')).toBe('1 song');
    expect(plural(0, 'song')).toBe('0 songs');
    expect(plural(2, 'song')).toBe('2 songs');
  });

  it('takes an irregular plural', () => {
    expect(plural(1, 'person', 'people')).toBe('1 person');
    expect(plural(3, 'person', 'people')).toBe('3 people');
  });
});

describe(truncate, () => {
  it('keeps text that fits', () => {
    expect(truncate('Song', 4)).toBe('Song');
  });

  it('ends cut text with an ellipsis, within the limit', () => {
    expect(truncate('abcdefgh', 5)).toBe('abcd…');
  });

  it('drops the spaces before the ellipsis', () => {
    expect(truncate('abc   defgh', 6)).toBe('abc…');
  });

  it('never splits a character made of two code units', () => {
    const cut = truncate(`${'a'.repeat(58)}🎵 and more`, 60);

    expect(cut).toBe(`${'a'.repeat(58)}…`);
    expect(cut.isWellFormed()).toBe(true);
  });

  it('keeps a whole character that fits before the ellipsis', () => {
    expect(truncate(`ab🎵cdef`, 6)).toBe('ab🎵c…');
  });
});
