import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TrackUnavailableError } from '../../../../src/application/errors.ts';
import { PlaybackAnnouncer } from '../../../../src/application/music/PlaybackAnnouncer.ts';
import { RecordingLogger } from '../../../fixtures/fakes.ts';
import { makeTrack } from '../../../fixtures/tracks.ts';

const GUILD_ID = 'guild-1';

function makeObserver() {
  return {
    playbackChanged: vi.fn(),
    playbackEnded: vi.fn(),
    trackFailed: vi.fn(),
    trackStarted: vi.fn(),
  };
}

describe(PlaybackAnnouncer, () => {
  const track = makeTrack();
  let logger: RecordingLogger;
  let observer: ReturnType<typeof makeObserver>;
  let announcer: PlaybackAnnouncer;

  beforeEach(() => {
    logger = new RecordingLogger();
    observer = makeObserver();
    announcer = new PlaybackAnnouncer({ guildId: GUILD_ID, logger, observers: [observer] });
  });

  it('reports changes and one end only after a track started', () => {
    announcer.changed();
    announcer.ended('stopped');
    expect(observer.playbackChanged).not.toHaveBeenCalled();
    expect(observer.playbackEnded).not.toHaveBeenCalled();

    announcer.trackStarted(track);
    announcer.changed();
    announcer.ended('finished');
    announcer.ended('stopped');
    announcer.changed();

    expect(observer.trackStarted).toHaveBeenCalledExactlyOnceWith(GUILD_ID, track);
    expect(observer.playbackChanged).toHaveBeenCalledExactlyOnceWith(GUILD_ID);
    expect(observer.playbackEnded).toHaveBeenCalledExactlyOnceWith(GUILD_ID, 'finished');
  });

  it.each([
    ['a warning', new TrackUnavailableError('private'), 'warn', 'private'],
    ['an error', new Error('ffmpeg exited'), 'error', 'playback'],
  ] as const)('logs %s and reports why a track failed', (_, error, level, failure) => {
    announcer.trackFailed(track, error);

    expect(observer.trackFailed).toHaveBeenCalledExactlyOnceWith(GUILD_ID, track, failure);
    expect(logger.contextOf(level, 'track playback failed')).toEqual({
      err: error,
      failure,
      trackId: track.id,
    });
  });

  it('tells the other observers when one throws', () => {
    const error = new Error('broken observer');
    const broken = {
      ...makeObserver(),
      trackStarted: () => {
        throw error;
      },
    };
    announcer = new PlaybackAnnouncer({ guildId: GUILD_ID, logger, observers: [broken, observer] });

    announcer.trackStarted(track);

    expect(observer.trackStarted).toHaveBeenCalledOnce();
    expect(logger.contextOf('error', 'playback observer failed')).toEqual({ err: error });
  });

  it('tells observers nothing once closed', () => {
    announcer.trackStarted(track);
    announcer.close();

    announcer.changed();
    announcer.ended('stopped');
    announcer.trackFailed(track, new Error('late'));

    expect(observer.playbackChanged).not.toHaveBeenCalled();
    expect(observer.playbackEnded).not.toHaveBeenCalled();
    expect(observer.trackFailed).not.toHaveBeenCalled();
  });
});
