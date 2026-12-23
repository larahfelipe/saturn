import type { AutocompleteInteraction } from 'discord.js';

import type { Logger } from '../../../application/ports/Logger.ts';
import type { AutocompleteChoice } from '../commands/CommandHandler.ts';
import type { Command } from '../commands/CommandRegistry.ts';

/** Offers no choices when the command has none, or fails to find any. */
export async function answerAutocomplete(
  interaction: AutocompleteInteraction,
  command: Command | undefined,
  logger: Logger,
): Promise<void> {
  let choices: readonly AutocompleteChoice[] = [];
  if (command?.autocomplete !== undefined && interaction.inCachedGuild()) {
    const { name, value } = interaction.options.getFocused(true);
    try {
      choices = await command.autocomplete({
        guildId: interaction.guildId,
        option: { name, value },
        userId: interaction.user.id,
      });
    } catch (error) {
      logger.error({ err: error }, 'autocomplete failed');
    }
  }
  try {
    await interaction.respond(choices);
  } catch (error) {
    logger.warn({ err: error }, 'failed to respond to autocomplete');
  }
}
