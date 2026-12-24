import type { ButtonInteraction } from 'discord.js';

import { UserInputError } from '../../../application/errors.ts';
import type { Withdrawal } from '../../../application/music/GuildPlayer.ts';
import type { Logger } from '../../../application/ports/Logger.ts';
import { withdrawRequest } from '../controls/withdrawRequest.ts';
import { userErrorMessage } from '../copy/errorMessages.ts';
import { CONTROL_FAILED_MESSAGE } from '../copy/messages.ts';
import { withdrawnMessage } from '../copy/trackMessages.ts';
import type { RequestTarget } from '../customIds/requestCustomId.ts';
import { privately } from '../Reply.ts';
import { noticeCard } from '../views/noticeCard.ts';
import { voiceChannelOf } from './interactionData.ts';
import type { InteractionDependencies } from './InteractionDependencies.ts';
import { respond } from './respond.ts';

export async function undoRequest(
  interaction: ButtonInteraction,
  { guildId, requestId }: RequestTarget,
  { cards, playback }: Pick<InteractionDependencies, 'cards' | 'playback'>,
  logger: Logger,
): Promise<void> {
  let withdrawal: Withdrawal;
  try {
    withdrawal = withdrawRequest({ cards, playback }, requestId, {
      guildId,
      userId: interaction.user.id,
      voiceChannelId: voiceChannelOf(interaction),
    });
  } catch (error) {
    if (!(error instanceof UserInputError)) throw error;
    logger.info({ control: 'undo', err: error }, 'command rejected');
    const message = userErrorMessage(error) ?? CONTROL_FAILED_MESSAGE;
    await respond(interaction, privately(message), logger);
    return;
  }
  try {
    await interaction.update(noticeCard(withdrawnMessage(withdrawal)));
  } catch (error) {
    logger.error({ err: error }, 'failed to respond to interaction');
  }
}
