import type { SearchCompletions } from '../../../application/music/SearchCompletions.ts';
import type { LinkFinder } from '../../../application/ports/TrackResolver.ts';
import type { BotProfile } from '../BotProfile.ts';
import type { ControlContext, ControlDependencies } from '../controls/Control.ts';
import type { Reply } from '../Reply.ts';
import type { HealthSource } from '../views/healthEmbed.ts';
import type { CommandDefinition, CommandName } from './commandDefinitions.ts';

/** A choice Discord shows under an option as a member types it. */
export interface AutocompleteChoice {
  readonly name: string;
  readonly value: string;
}

export interface AutocompleteContext {
  readonly guildId: string;
  /** The option the member is typing, with what they typed so far. */
  readonly option: { readonly name: string; readonly value: string };
  readonly userId: string;
}

export interface CommandContext extends CommandOrigin {
  readonly integerOption: (name: string) => number | undefined;
  readonly option: (name: string) => string | undefined;
}

export interface CommandDependencies extends ControlDependencies {
  readonly bot: () => BotProfile;
  readonly completions: Pick<SearchCompletions, 'complete'>;
  readonly definitions: readonly CommandDefinition[];
  readonly health: HealthSource;
}

export interface CommandHandler extends CommandRunner<CommandContext> {
  /** Choices for the option a member is typing. */
  autocomplete?(
    context: AutocompleteContext,
  ): Promise<readonly AutocompleteChoice[]> | readonly AutocompleteChoice[];
}

export type CommandHandlers = Readonly<Record<CommandName, CommandHandler>>;

export interface CommandOrigin extends ControlContext {
  /** The text channel the command was used in. */
  readonly channelId: string | undefined;
}

export interface CommandRunner<Context> {
  readonly defer?: boolean;
  execute(context: Context): Promise<Reply> | Reply;
  /** Refuses the command before it is deferred, so the reply can be private. Must not do I/O. */
  refuse?(context: Context): Reply | undefined;
}

export interface MessageCommandContext extends CommandOrigin {
  /** The message's text, a message it forwards, and their embeds' links and text. */
  readonly text: string;
}

export interface MessageCommandDependencies extends ControlDependencies {
  readonly links: LinkFinder;
}

export type MessageCommandHandler = CommandRunner<MessageCommandContext>;
