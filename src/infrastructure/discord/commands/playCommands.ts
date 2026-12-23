import { queryTooLongMessage } from '../copy/messages.ts';
import { privately } from '../Reply.ts';
import { queryChoices } from './autocompleteChoices.ts';
import { MAX_QUERY_LENGTH } from './commandDefinitions.ts';
import type { CommandDependencies, CommandHandler, CommandHandlers } from './CommandHandler.ts';
import { missingOption } from './missingOption.ts';
import { queueRequest } from './queueRequest.ts';
import { refuseOutsideVoice } from './refuseOutsideVoice.ts';

/** The commands that queue songs. */
export function playCommands(
  dependencies: Pick<CommandDependencies, 'cards' | 'completions' | 'playback'>,
): Pick<CommandHandlers, 'play' | 'playnext'> {
  const { completions } = dependencies;

  /**
   * Discord holds the query to the option's maximum length, but not text typed
   * for autocomplete, nor members on an older version of the command.
   */
  const play = (next: boolean): CommandHandler => ({
    async autocomplete({ option, userId }) {
      const typed = option.value.trim();
      if (typed.length > MAX_QUERY_LENGTH) return [];
      return queryChoices(typed, await completions.complete(typed, userId));
    },
    defer: true,
    execute(context) {
      const query = context.option('query');
      if (query === undefined) return missingOption('song query');
      if (query.length > MAX_QUERY_LENGTH) {
        return privately(queryTooLongMessage(MAX_QUERY_LENGTH));
      }
      return queueRequest(dependencies, context, query, next);
    },
    refuse: refuseOutsideVoice,
  });

  return {
    play: play(false),
    playnext: play(true),
  };
}
