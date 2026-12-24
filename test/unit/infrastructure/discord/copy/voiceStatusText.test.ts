import { describe, expect, it } from 'vitest';

import { voiceStatusText } from '../../../../../src/infrastructure/discord/copy/voiceStatusText.ts';
import { makeNowPlaying } from '../../../../fixtures/tracks.ts';

describe(voiceStatusText, () => {
  it.each([
    [false, '🎶 Track aaaaaaaaaaa'],
    [true, '⏸️ Track aaaaaaaaaaa'],
  ])('marks a paused song (%s)', (paused, text) => {
    expect(voiceStatusText(makeNowPlaying({ paused }))).toBe(text);
  });
});
