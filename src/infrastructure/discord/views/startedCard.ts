import type { Track } from '../../../domain/music/Track.ts';
import { trackLink } from '../format/markdown.ts';
import { card, text } from './components.ts';
import type { CardPayload } from './components.ts';
import type { RequestRow } from './requestRows.ts';
import { COLORS } from './theme.ts';
import { trackMeta } from './trackText.ts';
import { withArtwork } from './withArtwork.ts';

export function startedCard(track: Track, rows: readonly RequestRow[]): CardPayload {
  return card(COLORS.playing, [
    ...withArtwork(track.artworkUrl, track.title, [
      text('-# ▶️ Now playing'),
      text(`### ${trackLink(track)}\n${trackMeta(track)}`),
      text(`-# Requested by <@${track.requestedBy}>`),
    ]),
    ...rows,
  ]);
}
