import { describe, expect, it } from 'vitest';

import { truncate } from '../../../../../src/infrastructure/discord/format/text.ts';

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
