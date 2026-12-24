import type { PlayResult, SwapResult, Withdrawal } from '../../../application/music/GuildPlayer.ts';
import type { Track } from '../../../domain/music/Track.ts';
import { boldTitle, trackLink } from '../format/markdown.ts';
import { startText } from '../format/time.ts';

export function movedMessage(track: Track, position: number): string {
  return `Moved ${trackLink(track)} to position ${position}`;
}

export function pickedMessage(result: PlayResult): string {
  if (result.status !== 'queued') return `Playing ${boldTitle(result.track)}`;
  const added = `Added ${boldTitle(result.track)} to the queue at position ${result.position}`;
  return result.startsInMs === undefined ? added : `${added}\n${startText(result.startsInMs)}`;
}

export function removedMessage(track: Track): string {
  return `Removed ${trackLink(track)} from the queue`;
}

export function skippedToMessage(track: Track): string {
  return `Skipped to ${trackLink(track)} ⏭️`;
}

export function suggestionsMessage(track: Track): string {
  return `Songs like ${boldTitle(track)} on YouTube Music:`;
}

export function swappedMessage(result: SwapResult): string {
  const swapped = `Swapped for ${trackLink(result.track)}`;
  return result.status === 'queued' ? `${swapped} at position ${result.position}` : swapped;
}

export function withdrawnMessage({ playing, track }: Withdrawal): string {
  const requester = `<@${track.requestedBy}>`;
  return playing
    ? `${requester} skipped ${trackLink(track)} and removed it from the queue`
    : `${requester} removed ${trackLink(track)} from the queue`;
}
