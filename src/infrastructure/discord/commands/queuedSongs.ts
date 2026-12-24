import { RequestNotFoundError } from '../../../application/errors.ts';
import type { Track } from '../../../domain/music/Track.ts';

export interface QueuedSong {
  readonly position: number;
  readonly track: Track;
}

const CHOICE_VALUE = /^(?<position>\d+) (?<url>https:\S+)$/;
const WHOLE_NUMBER = /^\d+$/;

/** The position a member means by a choice, a number or part of a title, unless it is unclear. */
export function findQueuedPosition(upcoming: readonly Track[], text: string): number | undefined {
  const typed = text.trim();
  const choice = CHOICE_VALUE.exec(typed)?.groups;
  if (choice !== undefined) return chosenPosition(upcoming, Number(choice.position), choice.url);
  const position = WHOLE_NUMBER.test(typed) ? Number(typed) : undefined;
  if (position !== undefined && position >= 1 && position <= upcoming.length) return position;
  const [match, ...others] = typed.length === 0 ? [] : queuedSongsMatching(upcoming, typed);
  return match !== undefined && others.length === 0 ? match.position : position;
}

export function queuedSongsMatching(upcoming: readonly Track[], typed: string): QueuedSong[] {
  const needle = typed.trim().toLowerCase();
  return upcoming
    .map((track, index) => ({ position: index + 1, track }))
    .filter(
      ({ position, track }) =>
        String(position).startsWith(needle) ||
        track.title.toLowerCase().includes(needle) ||
        track.artist?.name.toLowerCase().includes(needle) === true,
    );
}

/** Names the song as well as its position, since the queue can change before the choice is sent. */
export function queuedSongValue({ position, track }: QueuedSong): string {
  return `${position} ${track.url}`;
}

function chosenPosition(
  upcoming: readonly Track[],
  position: number,
  url: string | undefined,
): number {
  if (upcoming[position - 1]?.url === url) return position;
  const index = upcoming.findIndex((track) => track.url === url);
  if (index === -1) throw new RequestNotFoundError();
  return index + 1;
}
