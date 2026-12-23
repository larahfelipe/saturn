import type { APISelectMenuOption } from 'discord.js';

import type { TrackAlternative } from '../../../application/ports/TrackResolver.ts';
import type { Track } from '../../../domain/music/Track.ts';
import { truncate } from '../format/text.ts';
import { formatDuration } from '../format/time.ts';

/** Discord allows options of at most 100 characters. */
export const MAX_OPTION_TEXT = 100;

export function alternativeOption(alternative: TrackAlternative): APISelectMenuOption {
  const { artist, durationMs, title, url } = alternative;
  return selectOption(title, url, artist, durationMs);
}

export function trackOption(track: Track): APISelectMenuOption {
  return selectOption(track.title, track.url, track.artist?.name, track.durationMs);
}

function selectOption(
  title: string,
  url: string,
  artist: string | undefined,
  durationMs: number,
): APISelectMenuOption {
  const length = durationMs > 0 ? formatDuration(durationMs) : 'Live';
  return {
    description: truncate(artist === undefined ? length : `${artist} · ${length}`, MAX_OPTION_TEXT),
    label: truncate(title, MAX_OPTION_TEXT),
    value: url,
  };
}
