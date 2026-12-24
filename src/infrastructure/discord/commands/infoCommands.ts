import { PONG_MESSAGE } from '../copy/messages.ts';
import { healthCard } from '../views/healthCard.ts';
import { helpCard } from '../views/helpCard.ts';
import type { CommandDependencies, CommandHandlers } from './CommandHandler.ts';

export function infoCommands({
  definitions,
  health,
}: Pick<CommandDependencies, 'definitions' | 'health'>): Pick<
  CommandHandlers,
  'health' | 'help' | 'ping'
> {
  return {
    health: {
      execute: ({ voiceChannelId }) => ({
        view: healthCard(health, voiceChannelId),
      }),
    },
    help: { execute: () => ({ view: helpCard(definitions) }) },
    ping: { execute: () => ({ content: PONG_MESSAGE }) },
  };
}
