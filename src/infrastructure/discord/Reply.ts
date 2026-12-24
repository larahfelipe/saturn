import type { APIActionRowComponent, APIComponentInMessageActionRow, APIEmbed } from 'discord.js';

import type { CardClaim } from './presenters/PlayerCardPresenter.ts';
import type { CardPayload } from './views/components.ts';

export interface Reply {
  /**
   * Sends the live player card instead of the other fields, which become the
   * fallback for when Discord rejects the card.
   */
  readonly card?: CardClaim;
  readonly components?: readonly APIActionRowComponent<APIComponentInMessageActionRow>[];
  readonly content?: string;
  readonly embeds?: readonly APIEmbed[];
  readonly ephemeral?: boolean;
  readonly followUp?: Omit<Reply, 'card' | 'followUp'>;
  /** Sent on its own: Discord takes no content or embeds beside it. */
  readonly view?: CardPayload;
}

export function privately(content: string): Reply {
  return { content, ephemeral: true };
}
