import type { TrackChapter } from '../../domain/music/Track.ts';

const MIN_CHAPTERS = 3;
const MIN_CHAPTER_MS = 10_000;

const CLOCK = String.raw`(?:\d{1,2}:)?\d{1,2}:\d{2}(?![\p{L}\p{N}:])`;
/** A timestamp, possibly in brackets or as a range, as in `[1:02]` or `1:02 - 3:45`. */
const TIMESTAMP = new RegExp(
  String.raw`[[(]?(?<![\p{L}\p{N}:])(${CLOCK})(?:\s*[-–—~]\s*${CLOCK})?[\])]?`,
  'u',
);
const SEPARATORS = /^[\s\-–—:|•·]+|[\s\-–—:|•·]+$/gu;

/**
 * The chapters a video description lists, under the rules YouTube applies to
 * them: the first at 0:00, at least three, each at least 10 seconds long.
 * Reading them from the description needs no request beyond the lookup;
 * chapters YouTube generates itself are not listed there.
 */
export function descriptionChapters(
  description: string | undefined,
  durationMs: number,
): readonly TrackChapter[] {
  if (description === undefined || durationMs <= 0) return [];
  const chapters: TrackChapter[] = [];
  for (const line of description.split(/\r?\n/u)) {
    const match = TIMESTAMP.exec(line);
    const time = match?.[1];
    if (match === null || time === undefined) continue;
    const startMs = parseTimestamp(time);
    if (startMs === undefined) continue;
    const previous = chapters.at(-1);
    if (previous === undefined && startMs !== 0) continue;
    if (previous !== undefined && startMs <= previous.startMs) break;
    if (startMs >= durationMs) break;
    const title = `${line.slice(0, match.index)} ${line.slice(match.index + match[0].length)}`;
    chapters.push({ startMs, title: title.replaceAll(SEPARATORS, '').replaceAll(/\s+/gu, ' ') });
  }
  if (chapters.length < MIN_CHAPTERS) return [];
  const ends = [...chapters.slice(1).map(({ startMs }) => startMs), durationMs];
  const long = chapters.every(
    ({ startMs }, index) => (ends[index] ?? 0) - startMs >= MIN_CHAPTER_MS,
  );
  return long ? chapters : [];
}

function parseTimestamp(timestamp: string): number | undefined {
  const parts = timestamp.split(':').map(Number);
  const [seconds = 0, minutes = 0, hours = 0] = parts.toReversed();
  if (seconds >= 60 || (parts.length === 3 && minutes >= 60)) return undefined;
  return ((hours * 60 + minutes) * 60 + seconds) * 1000;
}
