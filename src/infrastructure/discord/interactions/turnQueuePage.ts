import type { ButtonInteraction } from 'discord.js';

import type { Logger } from '../../../application/ports/Logger.ts';
import type { QueuePageTarget } from '../customIds/queuePageCustomId.ts';
import { queueReply } from '../views/queueView.ts';
import type { InteractionDependencies } from './InteractionDependencies.ts';

/** Shows the page in place, as the queue is now; anyone may turn it, as anyone may read it. */
export async function turnQueuePage(
  interaction: ButtonInteraction,
  { guildId, page }: QueuePageTarget,
  { bot, playback }: Pick<InteractionDependencies, 'bot' | 'playback'>,
  logger: Logger,
): Promise<void> {
  const reply = queueReply(bot(), playback, guildId, page);
  try {
    await interaction.update({ components: [], embeds: [], ...reply });
  } catch (error) {
    logger.error({ err: error }, 'failed to respond to interaction');
  }
}
