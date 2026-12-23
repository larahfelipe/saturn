import { MessageFlags } from 'discord.js';
import type { StringSelectMenuInteraction } from 'discord.js';

import type { SwapResult } from '../../../application/music/GuildPlayer.ts';
import type { Logger } from '../../../application/ports/Logger.ts';
import { swappedMessage } from '../copy/trackMessages.ts';
import type { RequestTarget } from '../customIds/requestCustomId.ts';
import { requestRows } from '../views/requestRows.ts';
import { trackOption } from '../views/selectOptions.ts';
import { nowPlayingEmbed, queuedEmbed } from '../views/trackEmbeds.ts';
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
  const components = requestRows({
    guildId,
    options: [trackOption(result.previous), ...options.filter(({ value }) => value !== query)],
    requestId,
    undo: !ephemeral,
  });
  const reply = ephemeral
    ? { components, content: swappedMessage(result) }
    : { components, embeds: [swappedEmbed(result)] };
  try {
    await interaction.editReply(reply);
  } catch (error) {
    logger.error({ err: error }, 'failed to respond to interaction');
  }
}

function swappedEmbed(result: SwapResult) {
  return result.status === 'queued'
    ? queuedEmbed(result.track, result.position, result.startsInMs)
    : nowPlayingEmbed(result.track);
}
