import type { Track, TrackChapter } from '../../../domain/music/Track.ts';
import { truncate } from '../format/text.ts';
import { formatDuration } from '../format/time.ts';
import { chaptersMatching } from './chaptersMatching.ts';
import type { AutocompleteChoice } from './CommandHandler.ts';
import { queuedSongsMatching, queuedSongValue } from './queuedSongs.ts';

/** Discord's limits on autocomplete choices. */
const MAX_CHOICES = 25;
const MAX_CHOICE_LENGTH = 100;

export function chapterChoices(
  chapters: readonly TrackChapter[],
  typed: string,
): AutocompleteChoice[] {
  return chaptersMatching(chapters, typed)
    .slice(0, MAX_CHOICES)
    .map(({ startMs, title }) => {
      const time = formatDuration(startMs);
      const name = title.length === 0 ? time : `${time} · ${title}`;
      return { name: truncate(name, MAX_CHOICE_LENGTH), value: time };
    });
}

/**
 * The text as typed first, so sending it unchanged stays one key away, then
 * the completions. Text too long for a choice is left out rather than cut.
 */
export function queryChoices(typed: string, completions: readonly string[]): AutocompleteChoice[] {
  const seen = new Set<string>();
  const choices: AutocompleteChoice[] = [];
  for (const value of [typed, ...completions]) {
    const key = value.toLowerCase();
    if (value.length === 0 || value.length > MAX_CHOICE_LENGTH || seen.has(key)) continue;
    seen.add(key);
    choices.push({ name: value, value });
    if (choices.length === MAX_CHOICES) break;
  }
  return choices;
}

export function queuedSongChoices(upcoming: readonly Track[], typed: string): AutocompleteChoice[] {
  return queuedSongsMatching(upcoming, typed)
    .map((song) => {
      const { position, track } = song;
      const artist = track.artist === undefined ? '' : ` · ${track.artist.name}`;
      const name = `${position}. ${track.title}${artist}`;
      return { name: truncate(name, MAX_CHOICE_LENGTH), value: queuedSongValue(song) };
    })
    .filter(({ value }) => value.length <= MAX_CHOICE_LENGTH)
    .slice(0, MAX_CHOICES);
}
