import { ButtonStyle, ComponentType } from 'discord.js';
import type {
  APIActionRowComponent,
  APIButtonComponent,
  APISelectMenuOption,
  APIStringSelectComponent,
} from 'discord.js';

import { requestCustomId } from '../customIds/requestCustomId.ts';
import { MAX_OPTION_TEXT } from './selectOptions.ts';

/** What the member who asked for a song can do with it from the reply. */
export interface RequestPanel {
  readonly guildId: string;
  /** The videos to offer instead. */
  readonly options: readonly APISelectMenuOption[];
  readonly requestId: string;
  readonly undo: boolean;
}

export type RequestRow =
  APIActionRowComponent<APIButtonComponent> | APIActionRowComponent<APIStringSelectComponent>;

/** Discord allows up to 25 options in a picker. */
const MAX_OPTIONS = 25;

/** The “Wrong song?” picker, when there are videos to offer, and the Undo button. */
export function requestRows({ guildId, options, requestId, undo }: RequestPanel): RequestRow[] {
  const offered = options
    .filter(
      ({ value }, index) =>
        value.length <= MAX_OPTION_TEXT &&
        options.findIndex((option) => option.value === value) === index,
    )
    .slice(0, MAX_OPTIONS);
  const rows: RequestRow[] = [];
  if (offered.length > 0) {
    rows.push({
      components: [
        {
          custom_id: requestCustomId('swap', guildId, requestId),
          options: offered,
          placeholder: 'Wrong song? Pick another result',
          type: ComponentType.StringSelect,
        },
      ],
      type: ComponentType.ActionRow,
    });
  }
  if (undo) {
    rows.push({
      components: [
        {
          custom_id: requestCustomId('undo', guildId, requestId),
          emoji: { name: '↩️' },
          label: 'Undo',
          style: ButtonStyle.Secondary,
          type: ComponentType.Button,
        },
      ],
      type: ComponentType.ActionRow,
    });
  }
  return rows;
}
