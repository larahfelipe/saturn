import type { StringSelectMenuInteraction } from 'discord.js';

import type { PlayResult } from '../../../application/music/GuildPlayer.ts';
import type { Logger } from '../../../application/ports/Logger.ts';
import { STALE_CONTROL_MESSAGE } from '../copy/messages.ts';
import { pickedMessage } from '../copy/trackMessages.ts';
import { privately } from '../Reply.ts';
import { suggestionRows } from '../views/suggestionRows.ts';
import { errorReply } from './errorReply.ts';
import { pickedValue, voiceChannelOf } from './interactionData.ts';
import type { InteractionDependencies } from './InteractionDependencies.ts';
import { respond } from './respond.ts';
import { sendFollowUp } from './sendFollowUp.ts';

export async function queueSuggestion(
  interaction: StringSelectMenuInteraction,
  guildId: string,
  { cards, playback, turns }: Pick<InteractionDependencies, 'cards' | 'playback' | 'turns'>,
  logger: Logger,
): Promise<void> {
  const query = pickedValue(interaction);
  if (query === undefined || guildId !== interaction.guildId) {
    logger.warn({ customId: interaction.customId }, 'rejected suggestion');
    await respond(interaction, privately(STALE_CONTROL_MESSAGE), logger);
    return;
  }
  try {
    await interaction.deferUpdate();
  } catch (error) {
    logger.error({ err: error }, 'failed to respond to interaction');
    return;
  }
  let result: PlayResult;
  try {
    result = await turns.run(guildId, Promise.resolve(), () =>
      playback.play({
        guildId,
        query,
        requestedBy: interaction.user.id,
        voiceChannelId: voiceChannelOf(interaction),
      }),
    );
  } catch (error) {
    await sendFollowUp(interaction, { ...errorReply(error, logger), ephemeral: true }, logger);
    return;
  }
  cards.useChannel(guildId, interaction.channelId);
  const others = interaction.component.options.filter(({ value }) => value !== query);
  try {
    await interaction.editReply({
      components: suggestionRows(guildId, others),
      content: pickedMessage(result),
    });
  } catch (error) {
    logger.error({ err: error }, 'failed to respond to interaction');
  }
}
