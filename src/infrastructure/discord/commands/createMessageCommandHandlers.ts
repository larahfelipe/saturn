import { NO_LINK_MESSAGE } from '../copy/messages.ts';
import { privately } from '../Reply.ts';
import { PLAY_MESSAGE_COMMAND } from './commandDefinitions.ts';
import type { MessageCommandName } from './commandDefinitions.ts';
import type { MessageCommandDependencies, MessageCommandHandler } from './CommandHandler.ts';
import { queueRequest } from './queueRequest.ts';
import { refuseOutsideVoice } from './refuseOutsideVoice.ts';

export function createMessageCommandHandlers(
  dependencies: MessageCommandDependencies,
): Readonly<Record<MessageCommandName, MessageCommandHandler>> {
  const { links } = dependencies;
  return {
    [PLAY_MESSAGE_COMMAND]: {
      defer: true,
      execute: (context) => {
        const link = links.findLink(context.text);
        if (link === undefined) return privately(NO_LINK_MESSAGE);
        return queueRequest(dependencies, context, link, false);
      },
      refuse: (context) =>
        refuseOutsideVoice(context) ??
        (links.findLink(context.text) === undefined ? privately(NO_LINK_MESSAGE) : undefined),
    },
  };
}
