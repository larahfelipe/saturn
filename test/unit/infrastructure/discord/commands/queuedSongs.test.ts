import { describe, expect, it } from 'vitest';

import { RequestNotFoundError } from '../../../../../src/application/errors.ts';
import {
  findQueuedPosition,
  queuedSongsMatching,
} from '../../../../../src/infrastructure/discord/commands/queuedSongs.ts';
import { makeTrack } from '../../../../fixtures/tracks.ts';

function song(title: string, artist = 'Someone') {
  return makeTrack({
    artist: { name: artist, url: undefined },
    title,
    url: `https://youtu.be/${title.replaceAll(' ', '-')}`,
  });
}

const UPCOMING = [
  song('Neon Harbor', 'Daft Punk'),
  song('Glass Tides'),
  song('Harbor Lights'),
  song('99 Balloons'),
  song('1999'),
];

describe(queuedSongsMatching, () => {
  it.each([
    ['', [1, 2, 3, 4, 5]],
    [' HARBOR ', [1, 3]],
    ['daft', [1]],
    ['2', [2]],
    ['99', [4, 5]],
    ['polka', []],
  ])('finds the songs matching "%s"', (typed, positions) => {
    expect(queuedSongsMatching(UPCOMING, typed).map(({ position }) => position)).toEqual(positions);
  });
});

describe(findQueuedPosition, () => {
  it.each([
    [' 2 ', 2],
    ['glass', 2],
    ['1999', 5],
    ['0', 0],
    ['42', 42],
    ['harbor', undefined],
    ['polka', undefined],
    [' ', undefined],
    ['-1', undefined],
    ['1.5', undefined],
  ])('takes "%s" to mean position %s', (text, position) => {
    expect(findQueuedPosition(UPCOMING, text)).toBe(position);
  });

  it('keeps to the chosen copy of a song queued twice', () => {
    const twice = [song('Again'), song('Other'), song('Again')];

    expect(findQueuedPosition(twice, '3 https://youtu.be/Again')).toBe(3);
  });

  it('follows a chosen song the queue has moved', () => {
    expect(findQueuedPosition(UPCOMING, '4 https://youtu.be/Glass-Tides')).toBe(2);
  });

  it('refuses a chosen song that has left the queue', () => {
    expect(() => findQueuedPosition(UPCOMING, '1 https://youtu.be/Gone')).toThrow(
      RequestNotFoundError,
    );
  });
});
