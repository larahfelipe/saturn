import type { ButtonInteraction } from 'discord.js';

import type { Logger } from '../../../application/ports/Logger.ts';
import { queueReply } from '../views/queueView.ts';
import type { InteractionDependencies } from './InteractionDependencies.ts';
import { respond } from './respond.ts';

export async function showQueue(
  interaction: ButtonInteraction,
  guildId: string,
  { bot, playback }: Pick<InteractionDependencies, 'bot' | 'playback'>,
  logger: Logger,
): Promise<void> {
  const reply = queueReply(bot(), playback, guildId);
  await respond(interaction, { ...reply, ephemeral: true }, logger);
}
