import type { NowPlaying } from '../../../application/music/NowPlaying.ts';

export function voiceStatusText({ paused, track }: NowPlaying): string {
  return `${paused ? '⏸️' : '🎶'} ${track.title}`;
}
