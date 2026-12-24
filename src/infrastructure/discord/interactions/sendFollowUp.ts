import type { Logger } from '../../../application/ports/Logger.ts';
import type { Reply } from '../Reply.ts';
import type { RepliableInteraction } from './interactionKinds.ts';
import { privateOptions, publicOptions } from './messageOptions.ts';

export async function sendFollowUp(
  interaction: RepliableInteraction,
  reply: Omit<Reply, 'card' | 'followUp'>,
  logger: Logger,
): Promise<void> {
  const { ephemeral = false, ...message } = reply;
  try {
    await interaction.followUp(ephemeral ? privateOptions(message) : publicOptions(message));
  } catch (error) {
    logger.error({ err: error }, 'failed to respond to interaction');
  }
}
