import { escapeMarkdown } from 'discord.js';
import type { APIEmbed } from 'discord.js';

import type { TrackFailure } from '../../application/errors.ts';
import type {
  NowPlaying,
  QueuedPlaylist,
  Withdrawal,
} from '../../application/music/GuildPlayer.ts';
import type { LoopMode } from '../../domain/music/LoopMode.ts';
import type { Track } from '../../domain/music/Track.ts';

export interface BotProfile {
  readonly avatarUrl: string | undefined;
  readonly username: string;
}

export const IDLE_MESSAGE = 'Nothing is playing right now. Use /play to start a song';
export const EMPTY_QUEUE_MESSAGE = 'The queue is empty';
export const QUEUE_CLEARED_MESSAGE = 'Queue cleared 🧹';
export const QUEUE_SHUFFLED_MESSAGE = 'Queue shuffled 🔀';
export const QUEUE_PAGE_SIZE = 10;
export const AUTOPLAY_MESSAGES = {
  off: 'Autoplay disabled',
  on: 'Autoplay enabled 📻 Songs like the last one will play once the queue ends',
} as const;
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
export const LOOP_MESSAGES: Readonly<Record<LoopMode, string>> = {
  off: 'Loop disabled ➡️',
  queue: 'Looping the queue 🔁',
  track: 'Looping the current song 🔂',
};
const LOOP_LABELS: Readonly<Record<LoopMode, string | undefined>> = {
  off: undefined,
  queue: '🔁 Looping the queue',
  track: '🔂 Looping this song',
};
export const ALREADY_PAUSED_MESSAGE = 'The song is already paused. Use /resume to continue';
export const NOT_PAUSED_MESSAGE = 'The song is already playing';
export const NOT_IN_VOICE_CHANNEL_MESSAGE = 'Join a voice channel first, then try again';
export const NO_LINK_MESSAGE = 'That message has no YouTube video or playlist link';
export const CONTROL_FAILED_MESSAGE = 'That cannot be done right now. Please try again in a moment';
export const STALE_CONTROL_MESSAGE =
  'This control is out of date. Use the latest player card or a slash command';
export const CONTROL_MESSAGES: Readonly<
  Record<'pause' | 'previous' | 'resume' | 'skip' | 'stop', string>
> = {
  pause: 'Playback paused ⏸️',
  previous: 'Went back a song ⏮️',
  resume: 'Playback resumed ▶️',
  skip: 'Song skipped ⏭️',
  stop: 'Playback stopped 🛑',
};

const POSITION_PATTERN = /^\d+(?::[0-5]?\d){0,2}$/u;

const COLORS = {
  playing: 0x1e_d7_60,
  queued: 0xff_b3_19,
  standard: 0x6e_76_e5,
} as const;

const PROGRESS_SEGMENTS = 20;

const NOW_PLAYING_ICON =
  'https://github.com/larahfelipe/saturn/blob/04d648edc74dcac7089d665e297b68c767b6ada3/src/assets/cd.gif?raw=true';

export function formatDuration(durationMs: number): string {
  const totalSeconds = Math.floor(durationMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}`
    : `${minutes}:${seconds}`;
}

export function formatPosition(elapsedMs: number, durationMs: number): string {
  if (durationMs <= 0) return formatDuration(elapsedMs);
  return `${formatDuration(Math.min(elapsedMs, durationMs))} / ${formatDuration(durationMs)}`;
}

export function formatProgress(elapsedMs: number, durationMs: number): string {
  if (durationMs <= 0) return formatPosition(elapsedMs, durationMs);
  const played = Math.min(
    Math.floor((elapsedMs / durationMs) * PROGRESS_SEGMENTS),
    PROGRESS_SEGMENTS - 1,
  );
  const bar = `${'━'.repeat(played)}●${'─'.repeat(PROGRESS_SEGMENTS - 1 - played)}`;
  return `${bar} ${formatPosition(elapsedMs, durationMs)}`;
}

/** A rough span such as “1 hour 5 minutes”, at least a minute. */
export function formatSpan(durationMs: number): string {
  const minutes = Math.max(1, Math.round(durationMs / 60_000));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const minuteText = `${rest} ${rest === 1 ? 'minute' : 'minutes'}`;
  if (hours === 0) return minuteText;
  const hourText = `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  return rest === 0 ? hourText : `${hourText} ${minuteText}`;
}

export function markdownLink(text: string, url: string): string {
  const label = escapeMarkdown(text).replaceAll(/[[\]]/g, String.raw`\$&`);
  return `[${label}](${url.replaceAll(')', '%29')})`;
}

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
 * Milliseconds from a time a member typed, as seconds (`83`), minutes and
 * seconds (`1:23`) or hours too (`1:02:03`).
 */
export function parsePosition(text: string): number | undefined {
  const time = text.trim();
  if (!POSITION_PATTERN.test(time)) return undefined;
  const positionMs = time.split(':').reduce((total, part) => total * 60 + Number(part), 0) * 1000;
  return Number.isSafeInteger(positionMs) ? positionMs : undefined;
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
  const songs = `${count} ${count === 1 ? 'song' : 'songs'}`;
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
  const songs = upcoming.length === 1 ? '1 song' : `${upcoming.length} songs`;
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

export function startText(startsInMs: number): string {
  return startsInMs < 60_000
    ? 'Starts in less than a minute'
    : `Starts in about ${formatSpan(startsInMs)}`;
}

export function trackLink(track: Track): string {
  return markdownLink(track.title, track.url);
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
