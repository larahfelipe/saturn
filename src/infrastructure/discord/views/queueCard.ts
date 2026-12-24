import { ButtonStyle, ComponentType } from 'discord.js';
import type { APIButtonComponent } from 'discord.js';

import type { NowPlaying } from '../../../application/music/GuildPlayer.ts';
import type { PlaybackService } from '../../../application/music/PlaybackService.ts';
import type { Track } from '../../../domain/music/Track.ts';
import { withLoopLabel } from '../copy/loopText.ts';
import { EMPTY_QUEUE_MESSAGE } from '../copy/messages.ts';
import { queuePageCustomId } from '../customIds/queuePageCustomId.ts';
import { trackLink } from '../format/markdown.ts';
import { plural } from '../format/text.ts';
import { formatDuration, formatPosition } from '../format/time.ts';
import { card, divider, row, text } from './components.ts';
import type { CardPayload } from './components.ts';
import { noticeCard } from './noticeCard.ts';
import { COLORS } from './theme.ts';
import { trackDuration } from './trackText.ts';

export interface QueuePageView {
  readonly current: NowPlaying;
  readonly guildId: string;
  readonly page: number;
  readonly upcoming: readonly Track[];
}

const QUEUE_PAGE_SIZE = 10;

export function queueCard(playback: PlaybackService, guildId: string, page = 1): CardPayload {
  const current = playback.nowPlaying(guildId);
  if (current === undefined) return noticeCard(EMPTY_QUEUE_MESSAGE);
  return queuePageCard({ current, guildId, page, upcoming: playback.upcoming(guildId) });
}

export function queuePageCard({ current, guildId, page, upcoming }: QueuePageView): CardPayload {
  const pages = Math.max(1, Math.ceil(upcoming.length / QUEUE_PAGE_SIZE));
  const shown = Math.min(Math.max(1, page), pages);
  const start = (shown - 1) * QUEUE_PAGE_SIZE;
  const entries = upcoming
    .slice(start, start + QUEUE_PAGE_SIZE)
    .map((track, index) => `\`${start + index + 1}.\` ${queueEntry(track, trackDuration(track))}`);
  const { elapsedMs, loop, paused, track } = current;
  const totalMs = upcoming.reduce((sum, { durationMs }) => sum + durationMs, 0);
  const summary = `Page ${shown}/${pages} · ${plural(upcoming.length, 'song')} · ${formatDuration(totalMs)} total`;
  return card(COLORS.standard, [
    text(
      `-# ${paused ? '⏸️ Paused' : '▶️ Now playing'}\n${queueEntry(track, formatPosition(elapsedMs, track.durationMs))}`,
    ),
    divider(),
    text(['**Up next**', ...(entries.length > 0 ? entries : ['Nothing queued'])].join('\n')),
    text(`-# ${withLoopLabel(summary, loop)}`),
    ...(pages > 1
      ? [
          row([
            pageButton(guildId, shown - 1, '◀️', 'Previous page', shown <= 1),
            pageButton(guildId, shown + 1, '▶️', 'Next page', shown >= pages),
          ]),
        ]
      : []),
  ]);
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
