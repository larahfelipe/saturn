import { escapeMarkdown } from 'discord.js';

import type { Track } from '../../../domain/music/Track.ts';
import { markdownLink } from '../format/markdown.ts';
import { formatDuration } from '../format/time.ts';

export function trackDuration(track: Track): string {
  return track.durationMs > 0 ? formatDuration(track.durationMs) : '🔴 Live';
}

export function trackMeta(track: Track): string {
  const { artist } = track;
  if (artist === undefined) return trackDuration(track);
  const name =
    artist.url === undefined ? escapeMarkdown(artist.name) : markdownLink(artist.name, artist.url);
  return `${name} · ${trackDuration(track)}`;
}
