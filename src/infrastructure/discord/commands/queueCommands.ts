import { EMPTY_QUEUE_MESSAGE, IDLE_MESSAGE, QUEUE_CLEARED_MESSAGE } from '../copy/messages.ts';
import { movedMessage, removedMessage, skippedToMessage } from '../copy/trackMessages.ts';
import { privately } from '../Reply.ts';
import type { Reply } from '../Reply.ts';
import { queueReply } from '../views/queueView.ts';
import { standardEmbed } from '../views/standardEmbed.ts';
import { nowPlayingProgressEmbed } from '../views/trackEmbeds.ts';
import type { CommandDependencies, CommandHandlers } from './CommandHandler.ts';
import { missingOption } from './missingOption.ts';

/** The commands that show or edit the queue. */
export function queueCommands({
  bot,
  cards,
  playback,
}: Pick<CommandDependencies, 'bot' | 'cards' | 'playback'>): Pick<
  CommandHandlers,
  'clear' | 'move' | 'nowplaying' | 'queue' | 'remove' | 'skipto'
> {
  const queueChanged = (description: string): Reply => ({
    embeds: [standardEmbed(bot(), description)],
  });

  return {
    clear: {
      execute: ({ guildId, voiceChannelId }) =>
        playback.clear(guildId, voiceChannelId) > 0
          ? { content: QUEUE_CLEARED_MESSAGE }
          : privately(EMPTY_QUEUE_MESSAGE),
    },
    move: {
      execute: ({ guildId, integerOption, voiceChannelId }) => {
        const from = integerOption('from');
        const to = integerOption('to');
        if (from === undefined || to === undefined) return missingOption('position');
        const track = playback.move(guildId, voiceChannelId, from, to);
        return queueChanged(movedMessage(track, to));
      },
    },
    nowplaying: {
      execute: ({ guildId }) => {
        const current = playback.nowPlaying(guildId);
        if (current === undefined) return privately(IDLE_MESSAGE);
        const embeds = [nowPlayingProgressEmbed(current)];
        const card = cards.claim(guildId, { progress: true, replace: true });
        return card === undefined ? { embeds } : { card, embeds };
      },
    },
    queue: {
      execute: ({ guildId, integerOption }) =>
        playback.nowPlaying(guildId) === undefined
          ? privately(EMPTY_QUEUE_MESSAGE)
          : queueReply(bot(), playback, guildId, integerOption('page')),
    },
    remove: {
      execute: ({ guildId, integerOption, voiceChannelId }) => {
        const position = integerOption('position');
        if (position === undefined) return missingOption('position');
        const track = playback.remove(guildId, voiceChannelId, position);
        return queueChanged(removedMessage(track));
      },
    },
    skipto: {
      execute: ({ guildId, integerOption, voiceChannelId }) => {
        const position = integerOption('position');
        if (position === undefined) return missingOption('position');
        const track = playback.skipTo(guildId, voiceChannelId, position);
        return queueChanged(skippedToMessage(track));
      },
    },
  };
}
