import type { NowPlaying } from '../../../application/music/GuildPlayer.ts';

export function voiceStatusText({ paused, track }: NowPlaying): string {
  return `${paused ? '⏸️' : '🎶'} ${track.title}`;
}
