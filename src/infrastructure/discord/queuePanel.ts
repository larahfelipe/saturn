import { ButtonStyle, ComponentType } from 'discord.js';
import type { APIActionRowComponent, APIButtonComponent } from 'discord.js';

export interface QueuePageTarget {
  readonly guildId: string;
  readonly page: number;
}

const CUSTOM_ID_PATTERN = /^queue:(\d{1,5}):(\d{17,20})$/u;

export function parseQueuePage(customId: string): QueuePageTarget | undefined {
  const [, page, guildId] = CUSTOM_ID_PATTERN.exec(customId) ?? [];
  if (page === undefined || guildId === undefined) return undefined;
  return { guildId, page: Number(page) };
}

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
    custom_id: `queue:${page}:${guildId}`,
    ...(disabled && { disabled }),
    emoji: { name: emoji },
    label,
    style: ButtonStyle.Secondary,
    type: ComponentType.Button,
  };
}
