import { ComponentType } from 'discord.js';
import type {
  APIActionRowComponent,
  APISelectMenuOption,
  APIStringSelectComponent,
} from 'discord.js';

const CUSTOM_ID_PATTERN = /^similar:(\d{17,20})$/u;

export function parseSuggestionGuild(customId: string): string | undefined {
  return CUSTOM_ID_PATTERN.exec(customId)?.[1];
}

/** A picker that queues one of `options`; no row without options, as Discord requires one. */
export function suggestionRows(
  guildId: string,
  options: readonly APISelectMenuOption[],
): APIActionRowComponent<APIStringSelectComponent>[] {
  if (options.length === 0) return [];
  return [
    {
      components: [
        {
          custom_id: `similar:${guildId}`,
          options: [...options],
          placeholder: 'Add one of these songs to the queue',
          type: ComponentType.StringSelect,
        },
      ],
      type: ComponentType.ActionRow,
    },
  ];
}
