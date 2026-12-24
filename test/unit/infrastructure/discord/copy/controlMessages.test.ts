import { describe, expect, it } from 'vitest';

import {
  redundantMessage,
  unchangedMessage,
} from '../../../../../src/infrastructure/discord/copy/controlMessages.ts';

describe(unchangedMessage, () => {
  const playing = { paused: false } as Parameters<typeof unchangedMessage>[1];

  it.each([
    [{ kind: 'shuffle' }, playing, 'Add at least two songs to the queue to shuffle it'],
    [{ kind: 'shuffle' }, undefined, 'Nothing is playing right now. Use /play to start a song'],
    [{ kind: 'skip' }, undefined, 'Nothing is playing right now. Use /play to start a song'],
    [{ kind: 'skip' }, playing, 'That cannot be done right now. Please try again in a moment'],
  ] as const)('explains why %o was refused', (control, current, message) => {
    expect(unchangedMessage(control, current)).toBe(message);
  });
});

describe(redundantMessage, () => {
  const playing = { paused: false } as Parameters<typeof redundantMessage>[1];
  const paused = { paused: true } as Parameters<typeof redundantMessage>[1];

  it.each([
    [{ kind: 'pause' }, paused, 'The song is already paused. Use /resume to continue'],
    [{ kind: 'resume' }, playing, 'The song is already playing'],
    [{ kind: 'pause' }, playing, undefined],
    [{ kind: 'resume' }, paused, undefined],
    [{ kind: 'resume' }, undefined, undefined],
    [{ kind: 'skip' }, playing, undefined],
  ] as const)('tells whether %o changes nothing', (control, before, message) => {
    expect(redundantMessage(control, before)).toBe(message);
  });
});
