import { MessageFlags } from 'discord.js';
import type { InteractionReplyOptions } from 'discord.js';

import type { Reply } from '../Reply.ts';
import type { CardPayload } from '../views/components.ts';

type ReplyMessage = Omit<Reply, 'card' | 'ephemeral' | 'followUp'>;

export function privateOptions({ view, ...message }: ReplyMessage): InteractionReplyOptions {
  return view === undefined
    ? { ...message, flags: MessageFlags.Ephemeral }
    : { ...view, flags: [view.flags, MessageFlags.Ephemeral] };
}

export function publicOptions({
  view,
  ...message
}: ReplyMessage): CardPayload | Omit<ReplyMessage, 'view'> {
  return view ?? message;
}
