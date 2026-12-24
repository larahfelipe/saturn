import { ButtonStyle, escapeMarkdown } from 'discord.js';

import { MIN_SHUFFLE_LENGTH } from '../../../application/music/GuildPlayer.ts';
import type { NowPlaying } from '../../../application/music/GuildPlayer.ts';
import { chapterAt } from '../../../domain/music/Track.ts';
import type { Track } from '../../../domain/music/Track.ts';
import { LOOP_LABELS, LOOP_NAMES } from '../copy/loopText.ts';
import { excerpt, trackLink } from '../format/markdown.ts';
import { plural } from '../format/text.ts';
import { formatDuration, formatProgress } from '../format/time.ts';
import { noteText } from './cardNote.ts';
import type { CardNote } from './cardNote.ts';
import { card, divider, row, text } from './components.ts';
import type { CardPayload } from './components.ts';
import { playerButton } from './playerButton.ts';
import { COLORS } from './theme.ts';
import { trackDuration, trackMeta } from './trackText.ts';
import { withArtwork } from './withArtwork.ts';

export interface PlayerCardView {
  readonly current: NowPlaying;
  readonly guildId: string;
  readonly note?: CardNote | undefined;
  /** Unix time in milliseconds. */
  readonly now: number;
  readonly progress?: boolean;
  readonly upcoming: readonly Track[];
}

const AUTOPLAY_SUMMARY = '📻 Autoplay on';
const MAX_CHAPTER_TITLE = 100;

export function playerCard(view: PlayerCardView): CardPayload {
  const { current, guildId } = view;
  const { paused, track } = current;
  const summary = withArtwork(track.artworkUrl, track.title, [
    text(`-# ${paused ? '⏸️ Paused' : '▶️ Now playing'}${channelSuffix(current.channelId)}`),
    text(`### ${trackLink(track)}\n${trackMeta(track)}`),
    text(timeText(view)),
  ]);
  const requested = current.autoplayed
    ? `Picked by autoplay, turned on by <@${track.requestedBy}>`
    : `Requested by <@${track.requestedBy}>`;
  return card(paused ? COLORS.paused : COLORS.playing, [
    ...summary,
    divider(),
    text(queueText(view.upcoming, current)),
    text(`-# ${view.note === undefined ? requested : `${requested} · ${noteText(view.note)}`}`),
    row([
      playerButton(
        guildId,
        'previous',
        '⏮️',
        'Previous',
        ButtonStyle.Secondary,
        !current.hasPrevious,
      ),
      paused
        ? playerButton(guildId, 'resume', '▶️', 'Resume', ButtonStyle.Success)
        : playerButton(guildId, 'pause', '⏸️', 'Pause', ButtonStyle.Secondary),
      playerButton(guildId, 'skip', '⏭️', 'Skip', ButtonStyle.Primary),
      playerButton(guildId, 'stop', '⏹️', 'Stop', ButtonStyle.Danger),
    ]),
    row([
      playerButton(
        guildId,
        'loop',
        current.loop === 'track' ? '🔂' : '🔁',
        `Loop: ${LOOP_NAMES[current.loop]}`,
        current.loop === 'off' ? ButtonStyle.Secondary : ButtonStyle.Success,
      ),
      playerButton(
        guildId,
        'shuffle',
        '🔀',
        'Shuffle',
        ButtonStyle.Secondary,
        view.upcoming.length < MIN_SHUFFLE_LENGTH,
      ),
      playerButton(
        guildId,
        'autoplay',
        '📻',
        `Autoplay: ${current.autoplay ? 'On' : 'Off'}`,
        current.autoplay ? ButtonStyle.Success : ButtonStyle.Secondary,
      ),
      playerButton(guildId, 'queue', '📜', 'Queue', ButtonStyle.Secondary),
      playerButton(guildId, 'similar', '✨', 'Similar', ButtonStyle.Secondary),
    ]),
  ]);
}

function channelSuffix(channelId: string | undefined): string {
  return channelId === undefined ? '' : ` · <#${channelId}>`;
}

function chapterText(track: Track, positionMs: number): string | undefined {
  const { chapters } = track;
  const index = chapterAt(chapters, positionMs);
  const chapter = chapters[index];
  if (chapter === undefined) return undefined;
  const count = `Chapter ${index + 1} of ${chapters.length}`;
  return chapter.title === '' ? count : `${count} · ${excerpt(chapter.title, MAX_CHAPTER_TITLE)}`;
}

function queueText(upcoming: readonly Track[], { autoplay, loop }: NowPlaying): string {
  const [next] = upcoming;
  const loopSummary = LOOP_LABELS[loop];
  if (next === undefined) {
    const empty = autoplay
      ? 'Nothing queued · 📻 autoplay picks the next song'
      : 'Nothing queued · add songs with `/play`';
    return loopSummary === undefined ? empty : `${empty}\n-# ${loopSummary}`;
  }
  const artist = next.artist === undefined ? '' : `, ${escapeMarkdown(next.artist.name)}`;
  const totalMs = upcoming.reduce((sum, { durationMs }) => sum + durationMs, 0);
  const summary = [
    ...(upcoming.length > 1 ? [plural(upcoming.length - 1, 'more song')] : []),
    `${formatDuration(totalMs)} queued`,
    ...(loopSummary === undefined ? [] : [loopSummary]),
    ...(autoplay ? [AUTOPLAY_SUMMARY] : []),
  ].join(' · ');
  return `**Up next** · ${trackLink(next)}${artist} · ${trackDuration(next)}\n-# ${summary}`;
}

function timeText({ current, now, progress = false }: PlayerCardView): string {
  const { elapsedMs, paused, track } = current;
  const live = track.durationMs <= 0;
  const position = Math.min(elapsedMs, live ? elapsedMs : track.durationMs);
  let line: string;
  if (paused) {
    line = live
      ? `Paused at ${formatDuration(position)}`
      : `Paused at ${formatDuration(position)} of ${formatDuration(track.durationMs)}`;
  } else if (live) {
    line = `🔴 Live · started <t:${Math.round((now - elapsedMs) / 1000)}:R>`;
  } else {
    line = `Ends <t:${Math.round((now + track.durationMs - position) / 1000)}:R>`;
  }
  const chapter = chapterText(track, position);
  const lines = [
    ...(chapter === undefined ? [] : [chapter]),
    line,
    ...(progress ? [formatProgress(elapsedMs, track.durationMs)] : []),
  ];
  return lines.join('\n');
}
