import type { CommandInteraction, Message, StringSelectMenuInteraction } from 'discord.js';

import type { CommandOrigin } from '../commands/CommandHandler.ts';
import { componentTexts } from './componentTexts.ts';
import type { ComponentInteraction } from './interactionKinds.ts';

export function commandOrigin(interaction: CommandInteraction<'cached'>): CommandOrigin {
  return {
    channelId: interaction.channelId,
    guildId: interaction.guildId,
    userId: interaction.user.id,
    voiceChannelId: interaction.member.voice.channelId ?? undefined,
  };
}

export function messageText(message: Message): string {
  return [message, ...message.messageSnapshots.values()]
    .flatMap(({ components, content, embeds }) => [
      content,
      ...componentTexts(components),
      ...embeds.flatMap(({ description, url }) => [url, description]),
    ])
    .filter((text) => typeof text === 'string' && text.length > 0)
    .join('\n');
}

export function pickedValue(interaction: StringSelectMenuInteraction): string | undefined {
  const [picked] = interaction.values;
  return interaction.component.options.find(({ value }) => value === picked)?.value;
}

export function voiceChannelOf(interaction: ComponentInteraction): string | undefined {
  return interaction.inCachedGuild()
    ? (interaction.member.voice.channelId ?? undefined)
    : undefined;
}
