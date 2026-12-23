import { ComponentType } from 'discord.js';
import type {
  APIActionRowComponent,
  APISelectMenuOption,
  APIStringSelectComponent,
} from 'discord.js';

import { suggestionCustomId } from '../customIds/suggestionCustomId.ts';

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
          custom_id: suggestionCustomId(guildId),
          options: [...options],
          placeholder: 'Add one of these songs to the queue',
          type: ComponentType.StringSelect,
        },
      ],
      type: ComponentType.ActionRow,
    },
  ];
}
