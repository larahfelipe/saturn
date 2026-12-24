import { plural } from './text.ts';

const POSITION_PATTERN = /^\d+(?::[0-5]?\d){0,2}$/u;

const PROGRESS_SEGMENTS = 20;

export function formatDuration(durationMs: number): string {
  const totalSeconds = Math.floor(durationMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}`
    : `${minutes}:${seconds}`;
}

export function formatPosition(elapsedMs: number, durationMs: number): string {
  if (durationMs <= 0) return formatDuration(elapsedMs);
  return `${formatDuration(Math.min(elapsedMs, durationMs))} / ${formatDuration(durationMs)}`;
}

export function formatProgress(elapsedMs: number, durationMs: number): string {
  if (durationMs <= 0) return formatPosition(elapsedMs, durationMs);
  const played = Math.min(
    Math.floor((elapsedMs / durationMs) * PROGRESS_SEGMENTS),
    PROGRESS_SEGMENTS - 1,
  );
  const bar = `${'━'.repeat(played)}●${'─'.repeat(PROGRESS_SEGMENTS - 1 - played)}`;
  return `${bar} ${formatPosition(elapsedMs, durationMs)}`;
}

/** A rough span such as “1 hour 5 minutes”, at least a minute. */
export function formatSpan(durationMs: number): string {
  const minutes = Math.max(1, Math.round(durationMs / 60_000));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const minuteText = plural(rest, 'minute');
  if (hours === 0) return minuteText;
  const hourText = plural(hours, 'hour');
  return rest === 0 ? hourText : `${hourText} ${minuteText}`;
}

/**
 * Milliseconds from a time a member typed, as seconds (`83`), minutes and
 * seconds (`1:23`) or hours too (`1:02:03`).
 */
export function parsePosition(text: string): number | undefined {
  const time = text.trim();
  if (!POSITION_PATTERN.test(time)) return undefined;
  const positionMs = time.split(':').reduce((total, part) => total * 60 + Number(part), 0) * 1000;
  return Number.isSafeInteger(positionMs) ? positionMs : undefined;
}

export function startText(startsInMs: number): string {
  return startsInMs < 60_000
    ? 'Starts in less than a minute'
    : `Starts in about ${formatSpan(startsInMs)}`;
}
