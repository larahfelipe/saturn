import { describe, expect, it } from 'vitest';

import {
  formatDuration,
  formatPosition,
  formatProgress,
  formatSpan,
  parsePosition,
  startText,
} from '../../../../../src/infrastructure/discord/format/time.ts';

describe(formatDuration, () => {
  it.each([
    [0, '0:00'],
    [999, '0:00'],
    [59_000, '0:59'],
    [600_000, '10:00'],
    [3_600_000, '1:00:00'],
    [3_723_000, '1:02:03'],
  ])('formats %i ms as %s', (durationMs, expected) => {
    expect(formatDuration(durationMs)).toBe(expected);
  });
});

describe(formatPosition, () => {
  it('shows only the elapsed time of a track without a duration', () => {
    expect(formatPosition(95_000, 0)).toBe('1:35');
    expect(formatPosition(95_000, 213_000)).toBe('1:35 / 3:33');
  });
});

describe(formatProgress, () => {
  it.each([
    [0, 200_000, '●─────────────────── 0:00 / 3:20'],
    [100_000, 200_000, '━━━━━━━━━━●───────── 1:40 / 3:20'],
    [199_999, 200_000, '━━━━━━━━━━━━━━━━━━━● 3:19 / 3:20'],
    [250_000, 200_000, '━━━━━━━━━━━━━━━━━━━● 3:20 / 3:20'],
    [95_000, 0, '1:35'],
  ])('shows %i ms of %i ms as %s', (elapsedMs, durationMs, expected) => {
    expect(formatProgress(elapsedMs, durationMs)).toBe(expected);
  });
});

describe(formatSpan, () => {
  it.each([
    [0, '1 minute'],
    [89_999, '1 minute'],
    [90_000, '2 minutes'],
    [3_600_000, '1 hour'],
    [3_660_000, '1 hour 1 minute'],
    [7_380_000, '2 hours 3 minutes'],
  ])('rounds %ims to the nearest minute', (durationMs, text) => {
    expect(formatSpan(durationMs)).toBe(text);
  });
});

describe(parsePosition, () => {
  it.each([
    ['83', 83_000],
    ['0', 0],
    ['1:23', 83_000],
    ['1:5', 65_000],
    ['90:00', 5_400_000],
    ['1:02:03', 3_723_000],
    [' 0:05 ', 5000],
  ])('reads %j as %i ms', (text, positionMs) => {
    expect(parsePosition(text)).toBe(positionMs);
  });

  it.each(['', 'soon', '1:60', '1:2:3:4', '-5', '1.5', ':30', '1:', '1:234', '9'.repeat(20)])(
    'refuses %j',
    (text) => {
      expect(parsePosition(text)).toBeUndefined();
    },
  );
});

describe(startText, () => {
  it('says less than a minute, or about how long', () => {
    expect(startText(59_999)).toBe('Starts in less than a minute');
    expect(startText(60_000)).toBe('Starts in about 1 minute');
    expect(startText(5_400_000)).toBe('Starts in about 1 hour 30 minutes');
  });
});
