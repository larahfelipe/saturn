import { MessageFlags } from 'discord.js';

import type { Logger } from '../../../application/ports/Logger.ts';
import type { Reply } from '../Reply.ts';
import type { RepliableInteraction } from './interactionKinds.ts';

export async function sendFollowUp(
  interaction: RepliableInteraction,
  reply: Omit<Reply, 'card' | 'followUp'>,
  logger: Logger,
): Promise<void> {
  const { ephemeral = false, ...message } = reply;
  const flags = ephemeral ? { flags: MessageFlags.Ephemeral as const } : {};
  try {
    await interaction.followUp({ ...message, ...flags });
  } catch (error) {
    logger.error({ err: error }, 'failed to respond to interaction');
  }
}
