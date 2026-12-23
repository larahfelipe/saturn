import type { APIEmbed } from 'discord.js';

import type {
  NowPlaying,
  QueuedPlaylist,
  Withdrawal,
} from '../../application/music/GuildPlayer.ts';
import type { LoopMode } from '../../domain/music/LoopMode.ts';
import type { Track } from '../../domain/music/Track.ts';
import { LOOP_LABELS } from './copy/loopText.ts';
import { markdownLink, trackLink } from './format/markdown.ts';
import { plural } from './format/text.ts';
import { formatDuration, formatPosition, formatProgress, startText } from './format/time.ts';
import { COLORS } from './views/theme.ts';

export interface BotProfile {
  readonly avatarUrl: string | undefined;
  readonly username: string;
}

export const QUEUE_PAGE_SIZE = 10;

const NOW_PLAYING_ICON =
  'https://github.com/larahfelipe/saturn/blob/04d648edc74dcac7089d665e297b68c767b6ada3/src/assets/cd.gif?raw=true';

export function nowPlayingEmbed(track: Track): APIEmbed {
  return {
    ...trackDetails(track),
    author: { icon_url: NOW_PLAYING_ICON, name: 'Now playing' },
    color: COLORS.playing,
    description: `Requested by <@${track.requestedBy}> Enjoy!`,
  };
}

/** The reply to `nowplaying` when Discord rejects the player card. */
export function nowPlayingProgressEmbed({ elapsedMs, loop, paused, track }: NowPlaying): APIEmbed {
  return {
    ...trackDetails(track),
    author: { icon_url: NOW_PLAYING_ICON, name: paused ? 'Paused' : 'Now playing' },
    color: COLORS.playing,
    description: `Requested by <@${track.requestedBy}>`,
    footer: { text: withLoop(formatProgress(elapsedMs, track.durationMs), loop) },
  };
}

/**
 * The reply to a playlist link: how many of its songs were queued and, when
 * something already plays, where the first of them is.
 */
export function playlistEmbed(
  first: Track,
  { complete, count, title, url }: QueuedPlaylist,
  queued?: { readonly position: number; readonly startsInMs: number | undefined },
  now = new Date(),
): APIEmbed {
  const songs = plural(count, 'song');
  const link = markdownLink(title, url);
  const lines = [
    complete
      ? `<@${first.requestedBy}> added ${songs} from ${link}`
      : `<@${first.requestedBy}> added the first ${songs} from ${link}, as many as the queue has room for`,
  ];
  if (queued !== undefined) {
    lines.push(`The first one is at position ${queued.position}`);
    if (queued.startsInMs !== undefined) lines.push(startText(queued.startsInMs));
  }
  return {
    author: { name: 'Queued playlist' },
    color: COLORS.queued,
    description: lines.join('\n'),
    ...(first.artworkUrl !== undefined && { thumbnail: { url: first.artworkUrl } }),
    timestamp: now.toISOString(),
  };
}

export function queuedEmbed(
  track: Track,
  position: number,
  startsInMs: number | undefined,
  now = new Date(),
): APIEmbed {
  const added = `Added to the queue by <@${track.requestedBy}> at position ${position}`;
  return {
    ...trackDetails(track),
    author: { name: 'Queued' },
    color: COLORS.queued,
    description: startsInMs === undefined ? added : `${added}\n${startText(startsInMs)}`,
    timestamp: now.toISOString(),
  };
}

export function queueEmbed(
  bot: BotProfile,
  current: NowPlaying,
  upcoming: readonly Track[],
  page: number,
  now = new Date(),
): APIEmbed {
  const { pages, shown } = queuePages(upcoming.length, page);
  const start = (shown - 1) * QUEUE_PAGE_SIZE;
  const entries = upcoming
    .slice(start, start + QUEUE_PAGE_SIZE)
    .map(
      (track, index) =>
        `\`${start + index + 1}.\` ${queueEntry(track, formatDuration(track.durationMs))}`,
    );
  const { elapsedMs, paused, track } = current;
  const description = [
    `**${paused ? 'Paused' : 'Now playing'}**`,
    queueEntry(track, formatPosition(elapsedMs, track.durationMs)),
    '',
    '**Up next**',
    ...(entries.length > 0 ? entries : ['Nothing queued']),
  ].join('\n');
  const totalMs = upcoming.reduce((sum, { durationMs }) => sum + durationMs, 0);
  const songs = plural(upcoming.length, 'song');
  return {
    ...standardEmbed(bot, description, now),
    footer: {
      text: withLoop(
        `Page ${shown}/${pages} · ${songs} · ${formatDuration(totalMs)} total`,
        current.loop,
      ),
    },
  };
}

export function queuePages(
  count: number,
  page: number,
): { readonly pages: number; readonly shown: number } {
  const pages = Math.max(1, Math.ceil(count / QUEUE_PAGE_SIZE));
  return { pages, shown: Math.min(Math.max(1, page), pages) };
}

export function standardEmbed(bot: BotProfile, description: string, now = new Date()): APIEmbed {
  return {
    author: { name: bot.username, ...avatar(bot) },
    color: COLORS.standard,
    description,
    footer: { text: 'From space' },
    timestamp: now.toISOString(),
  };
}

export function withdrawnEmbed(
  bot: BotProfile,
  { playing, track }: Withdrawal,
  now = new Date(),
): APIEmbed {
  const requester = `<@${track.requestedBy}>`;
  const description = playing
    ? `${requester} skipped ${trackLink(track)} and removed it from the queue`
    : `${requester} removed ${trackLink(track)} from the queue`;
  return standardEmbed(bot, description, now);
}

function avatar(bot: BotProfile): { icon_url?: string } {
  return bot.avatarUrl === undefined ? {} : { icon_url: bot.avatarUrl };
}

function queueEntry(track: Track, time: string): string {
  return `${trackLink(track)} · \`${time}\` · <@${track.requestedBy}>`;
}

function trackDetails(track: Track): APIEmbed {
  return {
    title: track.title,
    url: track.url,
    ...(track.artworkUrl !== undefined && { thumbnail: { url: track.artworkUrl } }),
    footer: { text: `Duration: ${formatDuration(track.durationMs)}` },
  };
}

function withLoop(text: string, loop: LoopMode): string {
  const label = LOOP_LABELS[loop];
  return label === undefined ? text : `${text} · ${label}`;
}
