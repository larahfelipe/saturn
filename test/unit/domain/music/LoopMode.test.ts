import { describe, expect, it } from 'vitest';

import { isLoopMode, nextLoopMode } from '../../../../src/domain/music/LoopMode.ts';

describe(isLoopMode, () => {
  it.each(['off', 'track', 'queue'])('accepts %s', (mode) => {
    expect(isLoopMode(mode)).toBe(true);
  });

  it.each(['', 'song', 'OFF', 'all'])('rejects %o', (mode) => {
    expect(isLoopMode(mode)).toBe(false);
  });
});

describe(nextLoopMode, () => {
  it('cycles from off to the queue, the song and back', () => {
    expect([nextLoopMode('off'), nextLoopMode('queue'), nextLoopMode('track')]).toEqual([
      'queue',
      'track',
      'off',
    ]);
  });
});
