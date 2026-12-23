import type { ButtonInteraction } from 'discord.js';

import type { Logger } from '../../../application/ports/Logger.ts';
import { restartSession } from '../controls/restartSession.ts';
import { NOT_IN_VOICE_CHANNEL_MESSAGE, STALE_CONTROL_MESSAGE } from '../copy/messages.ts';
import type { SessionAction } from '../customIds/playerCustomId.ts';
import { privately } from '../Reply.ts';
import type { Reply } from '../Reply.ts';
import { errorReply } from './errorReply.ts';
import { voiceChannelOf } from './interactionData.ts';
import type { InteractionDependencies } from './InteractionDependencies.ts';
import { respond } from './respond.ts';

export async function restartEndedSession(
  interaction: ButtonInteraction,
  action: SessionAction,
  guildId: string,
  { cards, playback, turns }: Pick<InteractionDependencies, 'cards' | 'playback' | 'turns'>,
  logger: Logger,
): Promise<void> {
  const session = cards.endedSession(guildId, interaction.message.id);
  if (session === undefined) {
    await respond(interaction, privately(STALE_CONTROL_MESSAGE), logger);
    return;
  }
  const voiceChannelId = voiceChannelOf(interaction);
  if (voiceChannelId === undefined) {
    await respond(interaction, privately(NOT_IN_VOICE_CHANNEL_MESSAGE), logger);
    return;
  }
  const origin = {
    channelId: interaction.channelId,
    guildId,
    userId: interaction.user.id,
    voiceChannelId,
  };
  const dependencies = { cards, playback };
  let reply: Reply;
  try {
    reply = await turns.run(guildId, interaction.deferReply(), () =>
      restartSession(dependencies, origin, session, action),
    );
  } catch (error) {
    reply = errorReply(error, logger);
  }
  await respond(interaction, reply, logger);
}
