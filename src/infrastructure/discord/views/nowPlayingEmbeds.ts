import type { APIEmbed } from 'discord.js';

import type { NowPlaying } from '../../../application/music/GuildPlayer.ts';
import type { Track } from '../../../domain/music/Track.ts';
import { withLoopLabel } from '../copy/loopText.ts';
import { formatDuration, formatProgress } from '../format/time.ts';
import { COLORS } from './theme.ts';

export function nowPlayingEmbed(track: Track): APIEmbed {
  return {
    ...trackDetails(track),
    author: { name: 'Now playing' },
    color: COLORS.playing,
    description: `Requested by <@${track.requestedBy}>`,
  };
}

export function nowPlayingProgressEmbed({ elapsedMs, loop, paused, track }: NowPlaying): APIEmbed {
  return {
    ...trackDetails(track),
    author: { name: paused ? 'Paused' : 'Now playing' },
    color: COLORS.playing,
    description: `Requested by <@${track.requestedBy}>`,
    footer: { text: withLoopLabel(formatProgress(elapsedMs, track.durationMs), loop) },
  };
}

function trackDetails(track: Track): APIEmbed {
  return {
    title: track.title,
    url: track.url,
    ...(track.artworkUrl !== undefined && { thumbnail: { url: track.artworkUrl } }),
    footer: { text: `Duration: ${formatDuration(track.durationMs)}` },
  };
}
