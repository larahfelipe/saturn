import { describe, expect, it } from 'vitest';

import { startedCard } from '../../../../../src/infrastructure/discord/views/startedCard.ts';
import { texts } from '../../../../fixtures/cards.ts';
import { makeTrack } from '../../../../fixtures/tracks.ts';

describe(startedCard, () => {
  it('shows the song that plays and who requested it', () => {
    const track = makeTrack({ artist: undefined, durationMs: 0, requestedBy: '42' });

    const payload = startedCard(track, []);

    expect(payload.components[0]).toMatchObject({ accent_color: 0x1e_d7_60 });
    expect(texts(payload)).toEqual([
      '-# ▶️ Now playing',
      `### [${track.title}](${track.url})\n🔴 Live`,
      '-# Requested by <@42>',
    ]);
  });
});
