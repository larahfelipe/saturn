export const IDLE_MESSAGE = 'Nothing is playing right now. Use /play to start a song';
export const EMPTY_QUEUE_MESSAGE = 'The queue is empty';
export const QUEUE_CLEARED_MESSAGE = 'Queue cleared 🧹';
export const NOTHING_TO_SHUFFLE_MESSAGE = 'Add at least two songs to the queue to shuffle it';
export const QUEUE_SHUFFLED_MESSAGE = 'Queue shuffled 🔀';
export const AUTOPLAY_MESSAGES = {
  off: 'Autoplay disabled',
  on: 'Autoplay enabled. Songs like the last one will play once the queue ends 📻',
} as const;
export const ALREADY_PAUSED_MESSAGE = 'The song is already paused. Use /resume to continue';
export const NOT_PAUSED_MESSAGE = 'The song is already playing';
export const NOT_IN_VOICE_CHANNEL_MESSAGE = 'Join a voice channel first, then try again';
export const NO_LINK_MESSAGE = 'That message has no YouTube video or playlist link';
export const CONTROL_FAILED_MESSAGE = 'That cannot be done right now. Please try again in a moment';
export const STALE_CONTROL_MESSAGE =
  'This control is out of date. Use the latest player card or a slash command';
export const CONTROL_MESSAGES: Readonly<
  Record<'pause' | 'previous' | 'resume' | 'skip' | 'stop', string>
> = {
  pause: 'Playback paused ⏸️',
  previous: 'Went back a song ⏮️',
  resume: 'Playback resumed ▶️',
  skip: 'Song skipped ⏭️',
  stop: 'Playback stopped 🛑',
};
export const UNEXPECTED_ERROR_MESSAGE = 'Something went wrong. Please try again later';
export const NO_SUGGESTIONS_MESSAGE = 'YouTube Music has no new songs like this one right now';
export const SUGGESTIONS_FAILED_MESSAGE =
  'Something went wrong while looking for similar songs. Please try again later';
export const POSITION_HINT = 'Use a time like 1:23 or 83, or pick one of the chapters';
export const QUEUED_SONG_HINT = 'Pick a song from the list, or use its position in the queue';
export const SWAP_PROMPT = 'Not the song you wanted? Pick another result.';
export const PONG_MESSAGE = 'Pong! 🏓';
export const SERVER_ONLY_MESSAGE = 'This command can only be used in a server';
export const UNKNOWN_COMMAND_MESSAGE = 'Unknown command';

export function missingOptionMessage(name: string): string {
  return `Missing ${name} option`;
}

export function queryTooLongMessage(maxLength: number): string {
  return `The song query can have at most ${maxLength} characters`;
}
