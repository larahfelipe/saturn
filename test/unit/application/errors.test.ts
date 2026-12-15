import { describe, expect, it } from 'vitest';

import {
  AudioStreamError,
  NoAudioFormatError,
  trackFailure,
  TrackResolutionError,
  TrackUnavailableError,
} from '../../../src/application/errors.ts';
import type { TrackFailure } from '../../../src/application/errors.ts';

describe(trackFailure, () => {
  it.each<[unknown, TrackFailure]>([
    [new TrackUnavailableError('age-restricted'), 'age-restricted'],
    [new TrackUnavailableError('private'), 'private'],
    [new NoAudioFormatError(), 'no-audio'],
    [new TrackResolutionError('timed out'), 'lookup'],
    [new AudioStreamError('Audio stream stalled'), 'playback'],
    [new Error('anything else'), 'playback'],
    ['not even an error', 'playback'],
  ])('describes %o as %s', (error, failure) => {
    expect(trackFailure(error)).toBe(failure);
  });
});
