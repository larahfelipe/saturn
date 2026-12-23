import { PONG_MESSAGE } from '../copy/messages.ts';
import { healthEmbed } from '../views/healthEmbed.ts';
import { helpEmbed } from '../views/helpEmbed.ts';
import type { CommandDependencies, CommandHandlers } from './CommandHandler.ts';

/** The commands about Saturn itself. */
export function infoCommands({
  bot,
  definitions,
  health,
}: Pick<CommandDependencies, 'bot' | 'definitions' | 'health'>): Pick<
  CommandHandlers,
  'health' | 'help' | 'ping'
> {
  return {
    health: {
      execute: ({ voiceChannelId }) => ({
        embeds: [healthEmbed(bot(), health, voiceChannelId)],
      }),
    },
    help: { execute: () => ({ embeds: [helpEmbed(bot(), definitions)] }) },
    ping: { execute: () => ({ content: PONG_MESSAGE }) },
  };
}
