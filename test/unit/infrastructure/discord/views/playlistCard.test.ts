import { describe, expect, it } from 'vitest';

import { playlistCard } from '../../../../../src/infrastructure/discord/views/playlistCard.ts';
import { texts } from '../../../../fixtures/cards.ts';
import { makeTrack } from '../../../../fixtures/tracks.ts';

const PLAYLIST = {
  complete: true,
  count: 12,
  title: 'Road [trip]',
  url: 'https://www.youtube.com/playlist?list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI',
};

describe(playlistCard, () => {
  const first = makeTrack({ requestedBy: '42' });
  const link = String.raw`[Road \[trip\]](${PLAYLIST.url})`;

  it('says how many songs of the playlist were queued, and by whom', () => {
    expect(texts(playlistCard(first, PLAYLIST))).toEqual([
      '-# 🎶 Playlist added to the queue',
      `### ${link}\n12 songs`,
      '-# Added by <@42>',
    ]);
  });

  it('says when only the first songs fit in the queue', () => {
    expect(texts(playlistCard(first, { ...PLAYLIST, complete: false }))[1]).toBe(
      `### ${link}\nThe first 12 songs, as many as the queue has room for`,
    );
  });

  it.each([
    [540_000, 'Starts in about 9 minutes\n-# Added by <@42>'],
    [undefined, '-# Added by <@42>'],
  ])('tells where the first song is and that it starts in %sms', (startsInMs, last) => {
    const lines = texts(playlistCard(first, PLAYLIST, { position: 3, startsInMs }));

    expect(lines[0]).toBe('-# 🎶 Playlist added to the queue · from position 3');
    expect(lines[2]).toBe(last);
  });
});
