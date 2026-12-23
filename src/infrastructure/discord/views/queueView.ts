import { ButtonStyle, ComponentType } from 'discord.js';
import type { APIActionRowComponent, APIButtonComponent, APIEmbed } from 'discord.js';

import type { NowPlaying } from '../../../application/music/GuildPlayer.ts';
import type { PlaybackService } from '../../../application/music/PlaybackService.ts';
import type { Track } from '../../../domain/music/Track.ts';
import type { BotProfile } from '../BotProfile.ts';
import { withLoopLabel } from '../copy/loopText.ts';
import { EMPTY_QUEUE_MESSAGE } from '../copy/messages.ts';
import { queuePageCustomId } from '../customIds/queuePageCustomId.ts';
import { trackLink } from '../format/markdown.ts';
import { plural } from '../format/text.ts';
import { formatDuration, formatPosition } from '../format/time.ts';
import type { Reply } from '../Reply.ts';
import { standardEmbed } from './standardEmbed.ts';

export const QUEUE_PAGE_SIZE = 10;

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
      text: withLoopLabel(
        `Page ${shown}/${pages} · ${songs} · ${formatDuration(totalMs)} total`,
        current.loop,
      ),
    },
  };
}

export function queuePageRows(
  guildId: string,
  shown: number,
  pages: number,
): APIActionRowComponent<APIButtonComponent>[] {
  if (pages <= 1) return [];
  return [
    {
      components: [
        pageButton(guildId, shown - 1, '◀️', 'Previous page', shown <= 1),
        pageButton(guildId, shown + 1, '▶️', 'Next page', shown >= pages),
      ],
      type: ComponentType.ActionRow,
    },
  ];
}

export function queuePages(
  count: number,
  page: number,
): { readonly pages: number; readonly shown: number } {
  const pages = Math.max(1, Math.ceil(count / QUEUE_PAGE_SIZE));
  return { pages, shown: Math.min(Math.max(1, page), pages) };
}

export function queueReply(
  bot: BotProfile,
  playback: PlaybackService,
  guildId: string,
  page = 1,
): Reply {
  const current = playback.nowPlaying(guildId);
  if (current === undefined) return { content: EMPTY_QUEUE_MESSAGE };
  const upcoming = playback.upcoming(guildId);
  const { pages, shown } = queuePages(upcoming.length, page);
  const embeds = [queueEmbed(bot, current, upcoming, shown)];
  return pages > 1 ? { components: queuePageRows(guildId, shown, pages), embeds } : { embeds };
}

function pageButton(
  guildId: string,
  page: number,
  emoji: string,
  label: string,
  disabled: boolean,
): APIButtonComponent {
  return {
    custom_id: queuePageCustomId(guildId, page),
    ...(disabled && { disabled }),
    emoji: { name: emoji },
    label,
    style: ButtonStyle.Secondary,
    type: ComponentType.Button,
  };
}

function queueEntry(track: Track, time: string): string {
  return `${trackLink(track)} · \`${time}\` · <@${track.requestedBy}>`;
}
