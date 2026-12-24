import {
  ApplicationCommandType,
  ContextMenuCommandBuilder,
  InteractionContextType,
  SlashCommandBuilder,
} from 'discord.js';
import type {
  RESTPostAPIChatInputApplicationCommandsJSONBody,
  RESTPostAPIContextMenuApplicationCommandsJSONBody,
  SlashCommandStringOption,
} from 'discord.js';

import { MAX_QUEUE_LENGTH } from '../../../application/music/GuildPlayer.ts';
import type { LoopMode } from '../../../domain/music/LoopMode.ts';

export type ApplicationCommandDefinition = CommandDefinition | MessageCommandDefinition;

export type CommandDefinition = RESTPostAPIChatInputApplicationCommandsJSONBody & {
  readonly name: CommandName;
};

export type CommandName =
  | 'autoplay'
  | 'clear'
  | 'health'
  | 'help'
  | 'loop'
  | 'move'
  | 'nowplaying'
  | 'pause'
  | 'ping'
  | 'play'
  | 'playnext'
  | 'previous'
  | 'queue'
  | 'remove'
  | 'resume'
  | 'seek'
  | 'shuffle'
  | 'skip'
  | 'skipto'
  | 'stop'
  | 'unpause';

export type MessageCommandDefinition = RESTPostAPIContextMenuApplicationCommandsJSONBody & {
  readonly name: MessageCommandName;
};

export type MessageCommandName = typeof PLAY_MESSAGE_COMMAND;

export const PLAY_MESSAGE_COMMAND = 'Play in Saturn';

type Configure = (builder: SlashCommandBuilder) => {
  toJSON(): RESTPostAPIChatInputApplicationCommandsJSONBody;
};

function define(
  name: CommandName,
  description: string,
  configure: Configure = (builder) => builder,
): CommandDefinition {
  const builder = new SlashCommandBuilder()
    .setName(name)
    .setDescription(description)
    .setContexts(InteractionContextType.Guild);
  return { ...configure(builder).toJSON(), name };
}

function defineMessageCommand(name: MessageCommandName): MessageCommandDefinition {
  const builder = new ContextMenuCommandBuilder()
    .setName(name)
    .setType(ApplicationCommandType.Message)
    .setContexts(InteractionContextType.Guild);
  return { ...builder.toJSON(), name };
}

function queuedSongOption(
  name: string,
): (option: SlashCommandStringOption) => SlashCommandStringOption {
  return (option) =>
    option
      .setName(name)
      .setDescription('The song, by its name or queue position')
      .setRequired(true)
      .setMaxLength(MAX_POSITION_LENGTH)
      .setAutocomplete(true);
}

/** Room for a YouTube link with its playlist and tracking parameters. */
export const MAX_QUERY_LENGTH = 300;

/** Room for a title, which a member can type instead of a time or queue position. */
const MAX_POSITION_LENGTH = 100;

const AUTOPLAY_CHOICES = [
  { name: 'On', value: 'on' },
  { name: 'Off', value: 'off' },
] as const;

const LOOP_CHOICES: readonly { readonly name: string; readonly value: LoopMode }[] = [
  { name: 'Off', value: 'off' },
  { name: 'Current song', value: 'track' },
  { name: 'Whole queue', value: 'queue' },
];

const queryOption: Configure = (builder) =>
  builder.addStringOption((option) =>
    option
      .setName('query')
      .setDescription('A YouTube video or playlist link, or what to search for')
      .setRequired(true)
      .setMaxLength(MAX_QUERY_LENGTH)
      .setAutocomplete(true),
  );

export const COMMAND_DEFINITIONS: readonly CommandDefinition[] = [
  define('play', 'Play a YouTube video or playlist, or queue it', queryOption),
  define('playnext', 'Queue a YouTube video or playlist ahead of the others', queryOption),
  define('pause', 'Pause the currently playing song'),
  define('resume', 'Resume the paused song'),
  define('unpause', 'Resume the paused song (same as /resume)'),
  define('previous', 'Play the previous song again'),
  define('skip', 'Skip the currently playing song'),
  define('skipto', 'Skip to a song in the queue', (builder) =>
    builder.addStringOption(queuedSongOption('position')),
  ),
  define('seek', 'Jump to a time or chapter of the current song', (builder) =>
    builder.addStringOption((option) =>
      option
        .setName('position')
        .setDescription('A time like 1:23, or a chapter')
        .setRequired(true)
        .setMaxLength(MAX_POSITION_LENGTH)
        .setAutocomplete(true),
    ),
  ),
  define('stop', 'Stop playback and clear the queue'),
  define('nowplaying', 'Show the currently playing song and its progress'),
  define('queue', 'Show the songs in the queue', (builder) =>
    builder.addIntegerOption((option) =>
      option.setName('page').setDescription('The page of the queue to show').setMinValue(1),
    ),
  ),
  define('remove', 'Remove a song from the queue', (builder) =>
    builder.addStringOption(queuedSongOption('position')),
  ),
  define('move', 'Move a song to another queue position', (builder) =>
    builder
      .addStringOption(queuedSongOption('from'))
      .addIntegerOption((option) =>
        option
          .setName('to')
          .setDescription('The new queue position of the song')
          .setRequired(true)
          .setMinValue(1)
          .setMaxValue(MAX_QUEUE_LENGTH),
      ),
  ),
  define('shuffle', 'Shuffle the queue'),
  define('loop', 'Repeat the current song or the whole queue', (builder) =>
    builder.addStringOption((option) =>
      option
        .setName('mode')
        .setDescription('What to repeat')
        .setRequired(true)
        .addChoices(...LOOP_CHOICES),
    ),
  ),
  define('autoplay', 'Keep playing songs like the last one once the queue ends', (builder) =>
    builder.addStringOption((option) =>
      option
        .setName('mode')
        .setDescription('Whether to keep playing')
        .setRequired(true)
        .addChoices(...AUTOPLAY_CHOICES),
    ),
  ),
  define('clear', 'Remove every song from the queue, keeping the current one'),
  define('ping', 'Check that Saturn responds'),
  define('health', 'Show how Saturn is running'),
  define('help', 'Show what Saturn can do and how to start'),
];

export const MESSAGE_COMMAND_DEFINITIONS: readonly MessageCommandDefinition[] = [
  defineMessageCommand(PLAY_MESSAGE_COMMAND),
];
