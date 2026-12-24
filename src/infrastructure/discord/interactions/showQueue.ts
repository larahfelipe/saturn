import type { ButtonInteraction } from 'discord.js';

import type { Logger } from '../../../application/ports/Logger.ts';
import { queueCard } from '../views/queueCard.ts';
import type { InteractionDependencies } from './InteractionDependencies.ts';
import { respond } from './respond.ts';

export async function showQueue(
  interaction: ButtonInteraction,
  guildId: string,
  { playback }: Pick<InteractionDependencies, 'playback'>,
  logger: Logger,
): Promise<void> {
  await respond(interaction, { ephemeral: true, view: queueCard(playback, guildId) }, logger);
}
