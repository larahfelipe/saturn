import { MessageFlags } from 'discord.js';
import type { StringSelectMenuInteraction } from 'discord.js';

import type { SwapResult } from '../../../application/music/GuildPlayer.ts';
import type { Logger } from '../../../application/ports/Logger.ts';
import { swappedMessage } from '../copy/trackMessages.ts';
import type { RequestTarget } from '../customIds/requestCustomId.ts';
import type { CardPayload } from '../views/components.ts';
import { queuedCard } from '../views/queuedCard.ts';
import { requestRows } from '../views/requestRows.ts';
import type { RequestRow } from '../views/requestRows.ts';
import { trackOption } from '../views/selectOptions.ts';
import { startedCard } from '../views/startedCard.ts';
import { errorReply } from './errorReply.ts';
import { voiceChannelOf } from './interactionData.ts';
import type { InteractionDependencies } from './InteractionDependencies.ts';
import { sendFollowUp } from './sendFollowUp.ts';

export async function swapRequest(
  interaction: StringSelectMenuInteraction,
  { guildId, requestId }: RequestTarget,
  query: string,
  { playback }: Pick<InteractionDependencies, 'playback'>,
  logger: Logger,
): Promise<void> {
  const { options } = interaction.component;
  try {
    await interaction.deferUpdate();
  } catch (error) {
    logger.error({ err: error }, 'failed to respond to interaction');
    return;
  }
  let result: SwapResult;
  try {
    result = await playback.swap({
      guildId,
      query,
      requestId,
      userId: interaction.user.id,
      voiceChannelId: voiceChannelOf(interaction),
    });
  } catch (error) {
    await sendFollowUp(interaction, { ...errorReply(error, logger), ephemeral: true }, logger);
    return;
  }
  const ephemeral = interaction.message.flags.has(MessageFlags.Ephemeral);
  const rows = requestRows({
    guildId,
    options: [trackOption(result.previous), ...options.filter(({ value }) => value !== query)],
    requestId,
    undo: !ephemeral,
  });
  const reply = ephemeral
    ? { components: rows, content: swappedMessage(result) }
    : swappedCard(result, rows);
  try {
    await interaction.editReply(reply);
  } catch (error) {
    logger.error({ err: error }, 'failed to respond to interaction');
  }
}

function swappedCard(result: SwapResult, rows: readonly RequestRow[]): CardPayload {
  return result.status === 'queued'
    ? queuedCard({ ...result, rows })
    : startedCard(result.track, rows);
}
