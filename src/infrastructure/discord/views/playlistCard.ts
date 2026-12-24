import type { QueuedPlaylist } from '../../../application/music/GuildPlayer.ts';
import type { Track } from '../../../domain/music/Track.ts';
import { markdownLink } from '../format/markdown.ts';
import { plural } from '../format/text.ts';
import { startText } from '../format/time.ts';
import { card, text } from './components.ts';
import type { CardPayload } from './components.ts';
import { COLORS } from './theme.ts';
import { withArtwork } from './withArtwork.ts';

export interface PlaylistStart {
  readonly position: number;
  readonly startsInMs: number | undefined;
}

export function playlistCard(
  first: Track,
  { complete, count, title, url }: QueuedPlaylist,
  start?: PlaylistStart,
): CardPayload {
  const songs = plural(count, 'song');
  const size = complete ? songs : `The first ${songs}, as many as the queue has room for`;
  const from = start === undefined ? '' : ` · from position ${start.position}`;
  const added = `-# Added by <@${first.requestedBy}>`;
  return card(
    COLORS.queued,
    withArtwork(first.artworkUrl, title, [
      text(`-# 🎶 Playlist added to the queue${from}`),
      text(`### ${markdownLink(title, url)}\n${size}`),
      text(start?.startsInMs === undefined ? added : `${startText(start.startsInMs)}\n${added}`),
    ]),
  );
}
