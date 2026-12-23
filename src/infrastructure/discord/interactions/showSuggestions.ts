import { MessageFlags } from 'discord.js';
import type { ButtonInteraction } from 'discord.js';

import { ExternalServiceError } from '../../../application/errors.ts';
import type { Suggestions } from '../../../application/music/PlaybackService.ts';
import type { Logger } from '../../../application/ports/Logger.ts';
import {
  IDLE_MESSAGE,
  NO_SUGGESTIONS_MESSAGE,
  SUGGESTIONS_FAILED_MESSAGE,
} from '../copy/messages.ts';
import { suggestionsMessage } from '../copy/trackMessages.ts';
import type { Reply } from '../Reply.ts';
import { alternativeOption } from '../views/selectOptions.ts';
import { suggestionRows } from '../views/suggestionRows.ts';
import { errorReply } from './errorReply.ts';
import { voiceChannelOf } from './interactionData.ts';
import type { InteractionDependencies } from './InteractionDependencies.ts';
import { respond } from './respond.ts';

/** Privately, since only the member who asked picks from them. */
export async function showSuggestions(
  interaction: ButtonInteraction,
  guildId: string,
  { playback }: Pick<InteractionDependencies, 'playback'>,
  logger: Logger,
): Promise<void> {
  try {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  } catch (error) {
    logger.error({ err: error }, 'failed to respond to interaction');
    return;
  }
  let reply: Reply;
  try {
    const found = await playback.suggest(guildId, voiceChannelOf(interaction), interaction.user.id);
    reply = suggestionsReply(guildId, found);
  } catch (error) {
    if (error instanceof ExternalServiceError) {
      logger.warn({ err: error }, 'suggestions failed');
      reply = { content: SUGGESTIONS_FAILED_MESSAGE };
    } else {
      reply = errorReply(error, logger);
    }
  }
  await respond(interaction, reply, logger);
}

function suggestionsReply(guildId: string, found: Suggestions | undefined): Reply {
  if (found === undefined) return { content: IDLE_MESSAGE };
  const { suggestions, track } = found;
  if (suggestions.length === 0) return { content: NO_SUGGESTIONS_MESSAGE };
  return {
    components: suggestionRows(
      guildId,
      suggestions.map((suggestion) => alternativeOption(suggestion)),
    ),
    content: suggestionsMessage(track),
  };
}
