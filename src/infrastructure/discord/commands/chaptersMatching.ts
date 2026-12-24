import type { TrackChapter } from '../../../domain/music/Track.ts';
import { formatDuration } from '../format/time.ts';

export function chaptersMatching(chapters: readonly TrackChapter[], text: string): TrackChapter[] {
  const needle = text.trim().toLowerCase();
  return chapters.filter(
    ({ startMs, title }) =>
      title.toLowerCase().includes(needle) || formatDuration(startMs).startsWith(needle),
  );
}
