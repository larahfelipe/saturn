import type { CommandInteraction } from 'discord.js';

import type { Logger } from '../../../application/ports/Logger.ts';
import type { CommandRunner } from '../commands/CommandHandler.ts';
import { SERVER_ONLY_MESSAGE, UNKNOWN_COMMAND_MESSAGE } from '../copy/messages.ts';
import type { Reply } from '../Reply.ts';
import { errorReply } from './errorReply.ts';
import type { InteractionDependencies } from './InteractionDependencies.ts';
import { respond } from './respond.ts';

type NamedRunner<Context> = CommandRunner<Context> & {
  readonly definition: { readonly name: string };
};

export async function runCommand<I extends CommandInteraction, Context>(
  interaction: I,
  command: NamedRunner<Context> | undefined,
  contextOf: (interaction: CommandInteraction<'cached'> & I) => Context,
  { metrics, turns }: Pick<InteractionDependencies, 'metrics' | 'turns'>,
  logger: Logger,
): Promise<void> {
  if (command === undefined) {
    logger.warn({}, 'unknown command');
    await respond(interaction, { content: UNKNOWN_COMMAND_MESSAGE, ephemeral: true }, logger);
    return;
  }
  if (!interaction.inCachedGuild()) {
    const reply = { content: SERVER_ONLY_MESSAGE, ephemeral: true };
    await respond(interaction, reply, logger);
    return;
  }

  metrics.recordCommand(command.definition.name);
  const context = contextOf(interaction);
  const refusal = command.refuse?.(context);
  if (refusal !== undefined) {
    logger.info({ reason: refusal.content }, 'command refused');
    await respond(interaction, refusal, logger);
    return;
  }
  const execute = (): Promise<Reply> | Reply => command.execute(context);
  let reply: Reply;
  try {
    reply = await (command.defer === true
      ? turns.run(interaction.guildId, interaction.deferReply(), execute)
      : execute());
  } catch (error) {
    reply = errorReply(error, logger);
  }
  await respond(interaction, reply, logger);
}
