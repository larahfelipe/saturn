import { ButtonStyle } from 'discord.js';

import type { PlaybackEndReason } from '../../../application/ports/PlaybackObserver.ts';
import { plural } from '../format/text.ts';
import { formatSpan } from '../format/time.ts';
import { noteText } from './cardNote.ts';
import type { CardNote } from './cardNote.ts';
import { card, row, text } from './components.ts';
import type { CardPayload } from './components.ts';
import { playerButton } from './playerButton.ts';
import { COLORS } from './theme.ts';

export interface EndedCardView {
  readonly channelId: string | undefined;
  readonly guildId: string;
  readonly note?: CardNote | undefined;
  readonly offers: boolean;
  readonly reason: PlaybackEndReason;
  readonly recap: SessionRecap | undefined;
}

export interface SessionRecap {
  readonly durationMs: number;
  readonly requesters: number;
  readonly songs: number;
}

export function endedCard(view: EndedCardView): CardPayload {
  const lines = [endReason(view)];
  if (view.note !== undefined && view.note.kind !== 'stop') lines.push(`-# ${noteText(view.note)}`);
  return card(COLORS.ended, [
    text('### ⏹️ Playback ended'),
    text(lines.join('\n')),
    ...(view.recap === undefined ? [] : [text(`-# ${recapText(view.recap)}`)]),
    ...(view.offers
      ? [
          row([
            playerButton(view.guildId, 'replay', '🔄', 'Play again', ButtonStyle.Primary),
            playerButton(view.guildId, 'radio', '📻', 'Keep the vibe', ButtonStyle.Secondary),
          ]),
        ]
      : []),
  ]);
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

function recapText({ durationMs, requesters, songs }: SessionRecap): string {
  return `${plural(songs, 'song')} · ${formatSpan(durationMs)} · from ${plural(requesters, 'person', 'people')}`;
}
