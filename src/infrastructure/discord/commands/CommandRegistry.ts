import type {
  ApplicationCommandDefinition,
  CommandDefinition,
  CommandName,
  MessageCommandDefinition,
  MessageCommandName,
} from './commandDefinitions.ts';
import type { CommandHandler, MessageCommandHandler } from './CommandHandler.ts';

export interface ApplicationCommandSink {
  set(commands: readonly ApplicationCommandDefinition[]): Promise<unknown>;
}

export interface Command extends CommandHandler {
  readonly definition: CommandDefinition;
}

export interface MessageCommand extends MessageCommandHandler {
  readonly definition: MessageCommandDefinition;
}

export interface MessageCommands {
  readonly definitions: readonly MessageCommandDefinition[];
  readonly handlers: Readonly<Record<MessageCommandName, MessageCommandHandler>>;
}

export class CommandRegistry {
  get definitions(): ApplicationCommandDefinition[] {
    return [...this.#commands.values(), ...this.#messageCommands.values()].map(
      ({ definition }) => definition,
    );
  }

  readonly #commands = new Map<string, Command>();
  readonly #messageCommands = new Map<string, MessageCommand>();

  constructor(
    definitions: readonly CommandDefinition[],
    handlers: Readonly<Record<CommandName, CommandHandler>>,
    messageCommands?: MessageCommands,
  ) {
    for (const definition of definitions) {
      register(this.#commands, { ...handlers[definition.name], definition });
    }
    if (messageCommands === undefined) return;
    for (const definition of messageCommands.definitions) {
      register(this.#messageCommands, { ...messageCommands.handlers[definition.name], definition });
    }
  }

  get(name: string): Command | undefined {
    return this.#commands.get(name);
  }

  messageCommand(name: string): MessageCommand | undefined {
    return this.#messageCommands.get(name);
  }

  async sync(sink: ApplicationCommandSink): Promise<void> {
    await sink.set(this.definitions);
  }
}

function register<T extends { readonly definition: { readonly name: string } }>(
  commands: Map<string, T>,
  command: T,
): void {
  const { name } = command.definition;
  if (commands.has(name)) throw new Error(`Duplicate command definition "${name}"`);
  commands.set(name, command);
}
