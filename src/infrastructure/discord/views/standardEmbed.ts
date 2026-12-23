import type { APIEmbed } from 'discord.js';

import type { BotProfile } from '../BotProfile.ts';
import { COLORS } from './theme.ts';

export function standardEmbed(bot: BotProfile, description: string, now = new Date()): APIEmbed {
  return {
    author: { name: bot.username, ...avatar(bot) },
    color: COLORS.standard,
    description,
    footer: { text: 'From space' },
    timestamp: now.toISOString(),
  };
}

function avatar(bot: BotProfile): { icon_url?: string } {
  return bot.avatarUrl === undefined ? {} : { icon_url: bot.avatarUrl };
}
