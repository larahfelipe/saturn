import { MessageFlags } from 'discord.js';

import type { Logger } from '../../../application/ports/Logger.ts';
import type { CardClaim, CardMessage } from '../presenters/PlayerCardPresenter.ts';
import type { Reply } from '../Reply.ts';
import type { RepliableInteraction } from './interactionKinds.ts';
import { sendFollowUp } from './sendFollowUp.ts';

export async function respond(
  interaction: RepliableInteraction,
  reply: Reply,
  logger: Logger,
): Promise<void> {
  const { followUp, ...first } = reply;
  const responded = await respondOnce(interaction, first, logger);
  if (responded && followUp !== undefined) await sendFollowUp(interaction, followUp, logger);
}

/**
 * A deferred reply keeps the visibility it was deferred with, so a private
 * answer replaces a public one, or edits it when it cannot be deleted.
 */
async function replacePublicReply(
  interaction: RepliableInteraction,
  message: Omit<Reply, 'card' | 'ephemeral' | 'followUp'>,
  logger: Logger,
): Promise<void> {
  try {
    await interaction.deleteReply();
  } catch (error) {
    logger.warn({ err: error }, 'failed to delete the public reply');
    await interaction.editReply(message);
    return;
  }
  await interaction.followUp({ ...message, flags: MessageFlags.Ephemeral });
}

async function respondOnce(
  interaction: RepliableInteraction,
  reply: Omit<Reply, 'followUp'>,
  logger: Logger,
): Promise<boolean> {
  const { card, ephemeral = false, ...message } = reply;
  if (card !== undefined) {
    const sent = await sendCard(interaction, card, logger);
    if (sent || (message.content === undefined && message.embeds === undefined)) return sent;
  }
  const flags = ephemeral ? { flags: MessageFlags.Ephemeral as const } : {};
  try {
    if (!interaction.deferred) await interaction.reply({ ...message, ...flags });
    else if (ephemeral && interaction.ephemeral !== true)
      await replacePublicReply(interaction, message, logger);
    else await interaction.editReply(message);
    return true;
  } catch (error) {
    logger.error({ err: error }, 'failed to respond to interaction');
    return false;
  }
}

async function sendCard(
  interaction: RepliableInteraction,
  card: CardClaim,
  logger: Logger,
): Promise<boolean> {
  let message: CardMessage | undefined;
  try {
    if (interaction.deferred) {
      message = await interaction.editReply(card.payload);
    } else {
      const response = await interaction.reply({ ...card.payload, withResponse: true });
      message = response.resource?.message ?? undefined;
    }
    return true;
  } catch (error) {
    logger.warn({ err: error }, 'player card reply failed');
    return false;
  } finally {
    card.settle(message);
  }
}
