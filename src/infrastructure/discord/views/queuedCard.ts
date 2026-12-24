import type { Track } from '../../../domain/music/Track.ts';
import { trackLink } from '../format/markdown.ts';
import { startText } from '../format/time.ts';
import { card, text } from './components.ts';
import type { CardPayload } from './components.ts';
import type { RequestRow } from './requestRows.ts';
import { COLORS } from './theme.ts';
import { trackMeta } from './trackText.ts';
import { withArtwork } from './withArtwork.ts';

export interface QueuedCardView {
  readonly position: number;
  readonly rows: readonly RequestRow[];
  readonly startsInMs: number | undefined;
  readonly track: Track;
}

export function queuedCard({ position, rows, startsInMs, track }: QueuedCardView): CardPayload {
  const added = `-# Added by <@${track.requestedBy}>`;
  return card(COLORS.queued, [
    ...withArtwork(track.artworkUrl, track.title, [
      text(`-# 🎶 Added to the queue · position ${position}`),
      text(`### ${trackLink(track)}\n${trackMeta(track)}`),
      text(startsInMs === undefined ? added : `${startText(startsInMs)}\n${added}`),
    ]),
    ...rows,
  ]);
}
