import { describe, expect, it } from 'vitest';

import { HISTORY_LENGTH } from '../../../../src/application/music/limits.ts';
import { PlayHistory } from '../../../../src/application/music/PlayHistory.ts';
import { makeEntry } from '../../../fixtures/tracks.ts';

describe(PlayHistory, () => {
  it('gives the songs back from the last played', () => {
    const history = new PlayHistory();
    const [first, second] = [makeEntry(), makeEntry()];
    history.add(first);
    history.add(second);

    expect(history.last).toBe(second);
    expect(history.takeLast()).toBe(second);
    expect(history.takeLast()).toBe(first);
    expect(history.takeLast()).toBeUndefined();
    expect(history.isEmpty).toBe(true);
  });

  it('keeps only the latest songs', () => {
    const history = new PlayHistory();
    const entries = Array.from({ length: HISTORY_LENGTH + 1 }, () => makeEntry());
    for (const entry of entries) history.add(entry);

    expect(history.snapshot()).toEqual(entries.slice(1));
  });

  it('forgets every play of one song, and only that one', () => {
    const history = new PlayHistory();
    const [kept, forgotten] = [makeEntry(), makeEntry()];
    for (const entry of [forgotten, kept, forgotten]) history.add(entry);

    history.forget(forgotten);

    expect(history.snapshot()).toEqual([kept]);
    expect(history.last).toBe(kept);
  });

  it('is empty once cleared', () => {
    const history = new PlayHistory();
    history.add(makeEntry());

    history.clear();

    expect(history.isEmpty).toBe(true);
    expect(history.last).toBeUndefined();
  });
});
