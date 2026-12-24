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
} from '../../../application/errors.ts';
import type { VoiceChannelProblem } from '../../../application/errors.ts';
import { plural } from '../format/text.ts';
import { formatDuration } from '../format/time.ts';
import { EMPTY_QUEUE_MESSAGE, NOT_IN_VOICE_CHANNEL_MESSAGE } from './messages.ts';
import { TRACK_FAILURE_REASONS } from './trackFailureReasons.ts';

type Explanation = (error: unknown) => string | undefined;

const VOICE_CHANNEL_MESSAGES: Readonly<Record<VoiceChannelProblem, string>> = {
  afk: 'I cannot play in the AFK channel. Join another voice channel, then try again',
  full: 'Your voice channel is full',
  'missing-permissions': 'I need permission to connect and speak in your voice channel',
  stage: 'I cannot play in stage channels. Join a voice channel, then try again',
};

const EXPLANATIONS: readonly Explanation[] = [
  explain(
    InvalidTrackUrlError,
    'That is not a YouTube video or playlist link. Check the link, or search by name',
  ),
  explain(
    TrackNotFoundError,
    'No YouTube video matches your search. Try other words, or paste a link',
  ),
  explain(NoAudioFormatError, 'No suitable audio track was found for this video'),
  explain(EmptyPlaylistError, 'That playlist has no videos I can play'),
  explain(AlreadyPlayingError, 'Music is already playing. Use /play to add a song'),
  explain(NoSuggestionsError, 'YouTube Music has no new songs like the last one right now'),
  explain(
    TrackUnavailableError,
    ({ reason }) => `I cannot play that video: ${TRACK_FAILURE_REASONS[reason]}`,
  ),
  explain(
    TrackResolutionError,
    'Something went wrong while searching for your song. Please try again later',
  ),
  explain(VoiceChannelUnusableError, ({ problem }) => VOICE_CHANNEL_MESSAGES[problem]),
  explain(NotInVoiceChannelError, NOT_IN_VOICE_CHANNEL_MESSAGE),
  explain(VoiceConnectionError, 'I could not join your voice channel. Please try again later'),
  explain(NoPreviousTrackError, 'There is no previous song to go back to'),
  explain(NotListeningError, 'You need to be in my voice channel to do that'),
  explain(RateLimitedError, ({ retryAfterMs }) => {
    const seconds = Math.ceil(retryAfterMs / 1000);
    return `You are adding songs too quickly. Please try again in ${plural(seconds, 'second')}`;
  }),
  explain(
    QueueFullError,
    ({ limit }) => `The queue is full (${limit} songs). Remove a song, or wait for one to finish`,
  ),
  explain(QueuePositionError, ({ size }) =>
    size === 0
      ? EMPTY_QUEUE_MESSAGE
      : `There is no song at that position. The queue has ${plural(size, 'song')}`,
  ),
  explain(PlaybackCancelledError, 'Playback was stopped before your song could be added'),
  explain(PlayerUnavailableError, 'Saturn is shutting down. Please try again later'),
  explain(RequestNotFoundError, 'That song is no longer in the queue'),
  explain(
    SeekPositionError,
    ({ durationMs }) =>
      `That is past the end of the song, which lasts ${formatDuration(durationMs)}`,
  ),
  explain(SeekUnavailableError, 'A live stream cannot jump to a time'),
  explain(NotRequesterError, 'Only the member who added this song can change it'),
];

export function userErrorMessage(error: unknown): string | undefined {
  return EXPLANATIONS.values()
    .map((explanation) => explanation(error))
    .find((message) => message !== undefined);
}

function explain<E>(
  type: abstract new (...args: never[]) => E,
  message: ((error: E) => string) | string,
): Explanation {
  return (error) => {
    if (!(error instanceof type)) return undefined;
    return typeof message === 'string' ? message : message(error);
  };
}
