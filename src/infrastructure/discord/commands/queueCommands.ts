import {
  EMPTY_QUEUE_MESSAGE,
  IDLE_MESSAGE,
  QUEUE_CLEARED_MESSAGE,
  QUEUED_SONG_HINT,
} from '../copy/messages.ts';
import { movedMessage, removedMessage, skippedToMessage } from '../copy/trackMessages.ts';
import { privately } from '../Reply.ts';
import type { Reply } from '../Reply.ts';
import { noticeCard } from '../views/noticeCard.ts';
import { nowPlayingProgressEmbed } from '../views/nowPlayingEmbeds.ts';
import { queueCard } from '../views/queueCard.ts';
import { queuedSongChoices } from './autocompleteChoices.ts';
import type {
  CommandContext,
  CommandDependencies,
  CommandHandler,
  CommandHandlers,
} from './CommandHandler.ts';
import { missingOption } from './missingOption.ts';
import { findQueuedPosition } from './queuedSongs.ts';

export function queueCommands({
  cards,
  playback,
}: Pick<CommandDependencies, 'cards' | 'playback'>): Pick<
  CommandHandlers,
  'clear' | 'move' | 'nowplaying' | 'queue' | 'remove' | 'skipto'
> {
  const editSong = (
    option: string,
    edit: (context: CommandContext, position: number) => Reply,
  ): CommandHandler => ({
    autocomplete: ({ guildId, option: { value } }) =>
      queuedSongChoices(playback.upcoming(guildId), value),
    execute: (context) => {
      const text = context.option(option);
      if (text === undefined) return missingOption('position');
      const upcoming = playback.upcoming(context.guildId);
      const position = findQueuedPosition(upcoming, text);
      if (position !== undefined) return edit(context, position);
      return privately(upcoming.length === 0 ? EMPTY_QUEUE_MESSAGE : QUEUED_SONG_HINT);
    },
  });

  return {
    clear: {
      execute: ({ guildId, voiceChannelId }) =>
        playback.clear(guildId, voiceChannelId) > 0
          ? { content: QUEUE_CLEARED_MESSAGE }
          : privately(EMPTY_QUEUE_MESSAGE),
    },
    move: editSong('from', ({ guildId, integerOption, voiceChannelId }, from) => {
      const to = integerOption('to');
      if (to === undefined) return missingOption('position');
      const track = playback.move(guildId, voiceChannelId, from, to);
      return { view: noticeCard(movedMessage(track, to)) };
    }),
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
          : { view: queueCard(playback, guildId, integerOption('page')) },
    },
    remove: editSong('position', ({ guildId, voiceChannelId }, position) => ({
      view: noticeCard(removedMessage(playback.remove(guildId, voiceChannelId, position))),
    })),
    skipto: editSong('position', ({ guildId, voiceChannelId }, position) => ({
      view: noticeCard(skippedToMessage(playback.skipTo(guildId, voiceChannelId, position))),
    })),
  };
}
