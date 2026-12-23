import { describe, expect, it } from 'vitest';

import {
  AlreadyPlayingError,
  EmptyPlaylistError,
  InvalidTrackUrlError,
  NoAudioFormatError,
  NoPreviousTrackError,
  NoSuggestionsError,
  NotInVoiceChannelError,
  NotListeningError,
  NotRequesterError,
  PlaybackCancelledError,
  PlayerUnavailableError,
  QueueFullError,
  QueuePositionError,
  RateLimitedError,
  RequestNotFoundError,
  SeekPositionError,
  SeekUnavailableError,
  TrackNotFoundError,
  TrackResolutionError,
  TrackUnavailableError,
  VoiceChannelUnusableError,
  VoiceConnectionError,
} from '../../../../../src/application/errors.ts';
import { userErrorMessage } from '../../../../../src/infrastructure/discord/copy/errorMessages.ts';

describe(userErrorMessage, () => {
  it.each([
    [
      new InvalidTrackUrlError(),
      'That is not a YouTube video or playlist link. Check the link, or search by name',
    ],
    [
      new TrackNotFoundError(),
      'No YouTube video matches your search. Try other words, or paste a link',
    ],
    [new NoAudioFormatError(), 'No suitable audio track was found for this video'],
    [new TrackUnavailableError('private'), 'I cannot play that video: it is private'],
    [
      new TrackUnavailableError('region-blocked'),
      'I cannot play that video: it is blocked where I am',
    ],
    [
      new TrackResolutionError('timeout'),
      'Something went wrong while searching for your song. Please try again later',
    ],
    [new NotInVoiceChannelError(), 'Join a voice channel first, then try again'],
    [
      new VoiceConnectionError('lost'),
      'I could not join your voice channel. Please try again later',
    ],
    [
      new VoiceChannelUnusableError('stage'),
      'I cannot play in stage channels. Join a voice channel, then try again',
    ],
    [
      new VoiceChannelUnusableError('afk'),
      'I cannot play in the AFK channel. Join another voice channel, then try again',
    ],
    [new VoiceChannelUnusableError('full'), 'Your voice channel is full'],
    [
      new VoiceChannelUnusableError('missing-permissions'),
      'I need permission to connect and speak in your voice channel',
    ],
    [
      new QueueFullError(100),
      'The queue is full (100 songs). Remove a song, or wait for one to finish',
    ],
    [new QueuePositionError(0), 'The queue is empty'],
    [new QueuePositionError(3), 'There is no song at that position. The queue has 3 songs'],
    [new NotListeningError(), 'You need to be in my voice channel to do that'],
    [new NoPreviousTrackError(), 'There is no previous song to go back to'],
    [new RateLimitedError(1000), 'You are adding songs too quickly. Please try again in 1 second'],
    [new RateLimitedError(4200), 'You are adding songs too quickly. Please try again in 5 seconds'],
    [new PlaybackCancelledError(), 'Playback was stopped before your song could be added'],
    [new PlayerUnavailableError(), 'Saturn is shutting down. Please try again later'],
    [new RequestNotFoundError(), 'That song is no longer in the queue'],
    [new NotRequesterError(), 'Only the member who added this song can change it'],
    [new SeekPositionError(213_000), 'That is past the end of the song, which lasts 3:33'],
    [new SeekUnavailableError(), 'A live stream cannot jump to a time'],
    [new EmptyPlaylistError(), 'That playlist has no videos I can play'],
    [new AlreadyPlayingError(), 'Music is already playing. Use /play to add a song'],
    [new NoSuggestionsError(), 'YouTube Music has no new songs like the last one right now'],
    [new Error('boom'), undefined],
    ['not an error', undefined],
  ])('maps %o', (error, message) => {
    expect(userErrorMessage(error)).toBe(message);
  });
});
