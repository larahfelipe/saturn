import { MessageFlags } from 'discord.js';
import type { ButtonInteraction } from 'discord.js';

import type { Logger } from '../../../application/ports/Logger.ts';
import type { QueuePageTarget } from '../customIds/queuePageCustomId.ts';
import { queueCard } from '../views/queueCard.ts';
import type { InteractionDependencies } from './InteractionDependencies.ts';
import { respond } from './respond.ts';

/** Anyone may turn the page. A queue an older version sent as an embed is answered privately. */
export async function turnQueuePage(
  interaction: ButtonInteraction,
  { guildId, page }: QueuePageTarget,
  { playback }: Pick<InteractionDependencies, 'playback'>,
  logger: Logger,
): Promise<void> {
  const view = queueCard(playback, guildId, page);
  if (!interaction.message.flags.has(MessageFlags.IsComponentsV2)) {
    await respond(interaction, { ephemeral: true, view }, logger);
    return;
  }
  try {
    await interaction.update(view);
  } catch (error) {
    logger.error({ err: error }, 'failed to respond to interaction');
  }
}
