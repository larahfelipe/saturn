import { ButtonStyle, ComponentType } from 'discord.js';
import type { APIActionRowComponent, APIButtonComponent } from 'discord.js';

import { queuePageCustomId } from './customIds/queuePageCustomId.ts';

export function queuePageRows(
  guildId: string,
  shown: number,
  pages: number,
): APIActionRowComponent<APIButtonComponent>[] {
  if (pages <= 1) return [];
  return [
    {
      components: [
        pageButton(guildId, shown - 1, '◀️', 'Previous page', shown <= 1),
        pageButton(guildId, shown + 1, '▶️', 'Next page', shown >= pages),
      ],
      type: ComponentType.ActionRow,
    },
  ];
}

function pageButton(
  guildId: string,
  page: number,
  emoji: string,
  label: string,
  disabled: boolean,
): APIButtonComponent {
  return {
    custom_id: queuePageCustomId(guildId, page),
    ...(disabled && { disabled }),
    emoji: { name: emoji },
    label,
    style: ButtonStyle.Secondary,
    type: ComponentType.Button,
  };
}
