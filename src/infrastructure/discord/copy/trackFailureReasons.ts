import type { TrackFailure } from '../../../application/errors.ts';

/** Why a song could not be played, to end a sentence with. */
export const TRACK_FAILURE_REASONS: Readonly<Record<TrackFailure, string>> = {
  'age-restricted': 'it is age-restricted',
  lookup: 'looking it up on YouTube failed',
  'members-only': 'it is for channel members only',
  'no-audio': 'it has no audio I can play',
  'not-found': 'it was removed or does not exist',
  'not-started': 'it has not started yet',
  playback: 'its audio stream failed',
  'premium-only': 'it needs YouTube Premium',
  private: 'it is private',
  'region-blocked': 'it is blocked where I am',
};
