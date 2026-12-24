import type { Track } from '../../domain/music/Track.ts';
import type { TrackAlternative } from '../ports/TrackResolver.ts';

/** The first suggestion that is no live stream and is not among `played`. */
export function firstNewSong(
  suggestions: readonly TrackAlternative[],
  played: readonly Track[],
): TrackAlternative | undefined {
  const taken = new Set(played.map(({ url }) => url));
  return suggestions.find(({ durationMs, url }) => durationMs > 0 && !taken.has(url));
}
