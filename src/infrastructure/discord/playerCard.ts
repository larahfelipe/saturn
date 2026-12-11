import {
  ButtonStyle,
  ComponentType,
  escapeMarkdown,
  MessageFlags,
  SeparatorSpacingSize,
} from 'discord.js';
import type {
  APIActionRowComponent,
  APIButtonComponent,
  APIComponentInContainer,
  APIMessageTopLevelComponent,
  APITextDisplayComponent,
} from 'discord.js';

import type { NowPlaying } from '../../application/music/GuildPlayer.ts';
import type { PlaybackEndReason } from '../../application/ports/PlaybackObserver.ts';
import type { LoopMode } from '../../domain/music/LoopMode.ts';
import type { Track } from '../../domain/music/Track.ts';
import { formatDuration, formatProgress, markdownLink, trackLink } from './replies.ts';

/** Who last changed playback, shown on the card. */
export type CardNote =
  | { readonly kind: 'loop'; readonly mode: LoopMode; readonly userId: string }
  | { readonly kind: 'pause' | 'resume' | 'shuffle' | 'stop'; readonly userId: string }
  | { readonly kind: 'skip'; readonly track: Track; readonly userId: string };

export interface CardPayload {
  readonly allowedMentions: { readonly parse: readonly [] };
  readonly components: readonly APIMessageTopLevelComponent[];
  readonly flags: MessageFlags.IsComponentsV2;
}

export interface EndedCardView {
  readonly channelId: string | undefined;
  readonly note?: CardNote | undefined;
  readonly reason: PlaybackEndReason;
  readonly recap: SessionRecap | undefined;
}

export type PlayerAction = 'loop' | 'pause' | 'queue' | 'resume' | 'shuffle' | 'skip' | 'stop';

export interface PlayerCardView {
  readonly current: NowPlaying;
  readonly guildId: string;
  readonly note?: CardNote | undefined;
  /** Unix time in milliseconds. */
  readonly now: number;
  readonly progress?: boolean;
  readonly upcoming: readonly Track[];
}

export interface SessionRecap {
  readonly durationMs: number;
  readonly requesters: number;
  readonly songs: number;
}

const ACCENTS = { ended: 0x80_84_8e, paused: 0xff_b3_19, playing: 0x1e_d7_60 } as const;
const PLAYER_ACTIONS: ReadonlySet<string> = new Set<PlayerAction>([
  'loop',
  'pause',
  'queue',
  'resume',
  'shuffle',
  'skip',
  'stop',
]);
const CUSTOM_ID_PATTERN = /^player:([a-z]+):(\d{17,20})$/;
/** Buttons on replies sent before the player card existed, which members may still press. */
const LEGACY_ID_PATTERN = /^([a-z]+)_(\d{17,20})$/;
const LEGACY_ACTIONS: ReadonlyMap<string, PlayerAction> = new Map([
  ['pause', 'pause'],
  ['skip', 'skip'],
  ['stop', 'stop'],
  ['unpause', 'resume'],
]);
const NEXT_LOOP_MODE: Readonly<Record<LoopMode, LoopMode>> = {
  off: 'queue',
  queue: 'track',
  track: 'off',
};
const LOOP_NAMES: Readonly<Record<LoopMode, string>> = {
  off: 'Off',
  queue: 'Queue',
  track: 'Song',
};
const LOOP_SUMMARIES: Readonly<Record<LoopMode, string | undefined>> = {
  off: undefined,
  queue: '🔁 Looping the queue',
  track: '🔂 Looping this song',
};
const MAX_QUOTED_TITLE = 60;

export function endedCard(view: EndedCardView): CardPayload {
  const lines = [endReason(view)];
  if (view.note !== undefined && view.note.kind !== 'stop') lines.push(`-# ${noteText(view.note)}`);
  return card(ACCENTS.ended, [
    text('### ⏹️ Playback ended'),
    text(lines.join('\n')),
    ...(view.recap === undefined ? [] : [text(`-# ${recapText(view.recap)}`)]),
  ]);
}

export function nextLoopMode(mode: LoopMode): LoopMode {
  return NEXT_LOOP_MODE[mode];
}

export function parsePlayerAction(
  customId: string,
): { readonly action: PlayerAction; readonly guildId: string } | undefined {
  const [, legacyName = '', legacyGuildId] = LEGACY_ID_PATTERN.exec(customId) ?? [];
  const legacyAction = LEGACY_ACTIONS.get(legacyName);
  if (legacyAction !== undefined && legacyGuildId !== undefined) {
    return { action: legacyAction, guildId: legacyGuildId };
  }
  const [, action, guildId] = CUSTOM_ID_PATTERN.exec(customId) ?? [];
  if (action === undefined || guildId === undefined || !isPlayerAction(action)) return undefined;
  return { action, guildId };
}

export function playerCard(view: PlayerCardView): CardPayload {
  const { current, guildId } = view;
  const { paused, track } = current;
  const details = [
    text(`-# ${paused ? '⏸️ Paused' : '▶️ Now playing'}${channelSuffix(current.channelId)}`),
    text(`### ${trackLink(track)}\n${trackMeta(track)}`),
    text(timeText(view)),
  ];
  const summary =
    track.artworkUrl === undefined
      ? details
      : [
          {
            accessory: {
              description: track.title.slice(0, 1024),
              media: { url: track.artworkUrl },
              type: ComponentType.Thumbnail,
            },
            components: details,
            type: ComponentType.Section,
          } as const,
        ];
  const requested = `Requested by <@${track.requestedBy}>`;
  return card(paused ? ACCENTS.paused : ACCENTS.playing, [
    ...summary,
    { divider: true, spacing: SeparatorSpacingSize.Small, type: ComponentType.Separator },
    text(queueText(view.upcoming, current.loop)),
    text(`-# ${view.note === undefined ? requested : `${requested} · ${noteText(view.note)}`}`),
    row([
      paused
        ? button(guildId, 'resume', '▶️', 'Resume', ButtonStyle.Success)
        : button(guildId, 'pause', '⏸️', 'Pause', ButtonStyle.Secondary),
      button(guildId, 'skip', '⏭️', 'Skip', ButtonStyle.Primary),
      button(guildId, 'stop', '⏹️', 'Stop', ButtonStyle.Danger),
    ]),
    row([
      button(
        guildId,
        'loop',
        current.loop === 'track' ? '🔂' : '🔁',
        `Loop: ${LOOP_NAMES[current.loop]}`,
        current.loop === 'off' ? ButtonStyle.Secondary : ButtonStyle.Success,
      ),
      button(guildId, 'shuffle', '🔀', 'Shuffle', ButtonStyle.Secondary),
      button(guildId, 'queue', '📜', 'Queue', ButtonStyle.Secondary),
    ]),
  ]);
}

export function playerCustomId(action: PlayerAction, guildId: string): string {
  return `player:${action}:${guildId}`;
}

function button(
  guildId: string,
  action: PlayerAction,
  emoji: string,
  label: string,
  style: ButtonStyle.Danger | ButtonStyle.Primary | ButtonStyle.Secondary | ButtonStyle.Success,
): APIButtonComponent {
  return {
    custom_id: playerCustomId(action, guildId),
    emoji: { name: emoji },
    label,
    style,
    type: ComponentType.Button,
  };
}

function card(accent: number, components: readonly APIComponentInContainer[]): CardPayload {
  return {
    allowedMentions: { parse: [] },
    components: [
      { accent_color: accent, components: [...components], type: ComponentType.Container },
    ],
    flags: MessageFlags.IsComponentsV2,
  };
}

function channelSuffix(channelId: string | undefined): string {
  return channelId === undefined ? '' : ` · <#${channelId}>`;
}

function duration(track: Track): string {
  return track.durationMs > 0 ? formatDuration(track.durationMs) : '🔴 Live';
}

function endReason({ channelId, note, reason }: EndedCardView): string {
  switch (reason) {
    case 'channel-empty': {
      const channel = channelId === undefined ? 'the voice channel' : `<#${channelId}>`;
      return `Everyone left ${channel}, so I left too.`;
    }
    case 'connection-lost': {
      return 'The voice connection was lost.';
    }
    case 'finished': {
      return 'The queue finished.';
    }
    case 'stopped': {
      return note?.kind === 'stop' ? `Stopped by <@${note.userId}>.` : 'Playback was stopped.';
    }
  }
}

function formatSpan(durationMs: number): string {
  const minutes = Math.max(1, Math.round(durationMs / 60_000));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const minuteText = `${rest} ${rest === 1 ? 'minute' : 'minutes'}`;
  if (hours === 0) return minuteText;
  const hourText = `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  return rest === 0 ? hourText : `${hourText} ${minuteText}`;
}

function isPlayerAction(value: string): value is PlayerAction {
  return PLAYER_ACTIONS.has(value);
}

function noteText(note: CardNote): string {
  const user = `<@${note.userId}>`;
  switch (note.kind) {
    case 'loop': {
      return `${user} set the loop to ${LOOP_NAMES[note.mode].toLowerCase()}`;
    }
    case 'pause': {
      return `paused by ${user}`;
    }
    case 'resume': {
      return `resumed by ${user}`;
    }
    case 'shuffle': {
      return `shuffled by ${user}`;
    }
    case 'skip': {
      return `${user} skipped “${quoted(note.track.title)}”`;
    }
    case 'stop': {
      return `stopped by ${user}`;
    }
  }
}

function plural(count: number, noun: string): string {
  return `${count} ${count === 1 ? noun : `${noun}s`}`;
}

function queueText(upcoming: readonly Track[], loop: LoopMode): string {
  const [next] = upcoming;
  const loopSummary = LOOP_SUMMARIES[loop];
  if (next === undefined) {
    const empty = 'Nothing queued · add songs with `/play`';
    return loopSummary === undefined ? empty : `${empty}\n-# ${loopSummary}`;
  }
  const artist = next.artist === undefined ? '' : `, ${escapeMarkdown(next.artist.name)}`;
  const totalMs = upcoming.reduce((sum, { durationMs }) => sum + durationMs, 0);
  const summary = [
    ...(upcoming.length > 1 ? [plural(upcoming.length - 1, 'more song')] : []),
    `${formatDuration(totalMs)} queued`,
    ...(loopSummary === undefined ? [] : [loopSummary]),
  ].join(' · ');
  return `**Up next** · ${trackLink(next)}${artist} · ${duration(next)}\n-# ${summary}`;
}

function quoted(title: string): string {
  const shortened =
    title.length > MAX_QUOTED_TITLE ? `${title.slice(0, MAX_QUOTED_TITLE - 1).trimEnd()}…` : title;
  return escapeMarkdown(shortened);
}

function recapText({ durationMs, requesters, songs }: SessionRecap): string {
  const people = requesters === 1 ? '1 person' : `${requesters} people`;
  return `${plural(songs, 'song')} · ${formatSpan(durationMs)} · from ${people}`;
}

function row(components: APIButtonComponent[]): APIActionRowComponent<APIButtonComponent> {
  return { components, type: ComponentType.ActionRow };
}

function text(content: string): APITextDisplayComponent {
  return { content, type: ComponentType.TextDisplay };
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
  return progress ? `${line}\n${formatProgress(elapsedMs, track.durationMs)}` : line;
}

function trackMeta(track: Track): string {
  const { artist } = track;
  if (artist === undefined) return duration(track);
  const name =
    artist.url === undefined ? escapeMarkdown(artist.name) : markdownLink(artist.name, artist.url);
  return `${name} · ${duration(track)}`;
}
