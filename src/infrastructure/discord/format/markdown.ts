import { escapeMarkdown } from 'discord.js';

import type { Track } from '../../../domain/music/Track.ts';
import { truncate } from './text.ts';

export function boldTitle(track: Track): string {
  return `**${escapeMarkdown(track.title)}**`;
}

export function excerpt(text: string, max: number): string {
  return escapeMarkdown(truncate(text, max));
}

export function markdownLink(text: string, url: string): string {
  const label = escapeMarkdown(text).replaceAll(/[[\]]/g, String.raw`\$&`);
  return `[${label}](${url.replaceAll(')', '%29')})`;
}

export function trackLink(track: Track): string {
  return markdownLink(track.title, track.url);
}
