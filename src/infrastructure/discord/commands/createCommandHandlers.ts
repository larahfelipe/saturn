import type { CommandDependencies, CommandHandlers } from './CommandHandler.ts';
import { controlCommands } from './controlCommands.ts';
import { infoCommands } from './infoCommands.ts';
import { playCommands } from './playCommands.ts';
import { queueCommands } from './queueCommands.ts';

export function createCommandHandlers(dependencies: CommandDependencies): CommandHandlers {
  return {
    ...controlCommands(dependencies),
    ...infoCommands(dependencies),
    ...playCommands(dependencies),
    ...queueCommands(dependencies),
  };
}
