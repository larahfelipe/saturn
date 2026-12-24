import {
  ApplicationCommandOptionType,
  ApplicationCommandType,
  InteractionContextType,
} from 'discord.js';
import { describe, expect, it } from 'vitest';

import {
  COMMAND_DEFINITIONS,
  MESSAGE_COMMAND_DEFINITIONS,
  PLAY_MESSAGE_COMMAND,
} from '../../../../../src/infrastructure/discord/commands/commandDefinitions.ts';
import type {
  CommandDefinition,
  CommandName,
} from '../../../../../src/infrastructure/discord/commands/commandDefinitions.ts';
import type { CommandHandler } from '../../../../../src/infrastructure/discord/commands/CommandHandler.ts';
import { CommandRegistry } from '../../../../../src/infrastructure/discord/commands/CommandRegistry.ts';
import type { MessageCommands } from '../../../../../src/infrastructure/discord/commands/CommandRegistry.ts';

function handlers(): Record<CommandName, CommandHandler> {
  const reply = (content: string): CommandHandler => ({ execute: () => ({ content }) });
  return {
    autoplay: reply('autoplay'),
    clear: reply('clear'),
    health: reply('health'),
    help: reply('help'),
    loop: reply('loop'),
    move: reply('move'),
    nowplaying: reply('nowplaying'),
    pause: reply('pause'),
    ping: reply('ping'),
    play: { defer: true, execute: () => ({ content: 'play' }) },
    playnext: { defer: true, execute: () => ({ content: 'playnext' }) },
    previous: reply('previous'),
    queue: reply('queue'),
    remove: reply('remove'),
    resume: reply('resume'),
    seek: reply('seek'),
    shuffle: reply('shuffle'),
    skip: reply('skip'),
    skipto: reply('skipto'),
    stop: reply('stop'),
    unpause: reply('unpause'),
  };
}

function messageCommands(definitions = MESSAGE_COMMAND_DEFINITIONS): MessageCommands {
  return {
    definitions,
    handlers: { [PLAY_MESSAGE_COMMAND]: { defer: true, execute: () => ({ content: 'menu' }) } },
  };
}

function optionsOf(command: CommandName): CommandDefinition['options'] {
  return COMMAND_DEFINITIONS.find(({ name }) => name === command)?.options;
}

describe('command definitions', () => {
  it('defines every command in registration order', () => {
    expect(COMMAND_DEFINITIONS.map(({ description, name }) => [name, description])).toEqual([
      ['play', 'Play a YouTube video or playlist, or queue it'],
      ['playnext', 'Queue a YouTube video or playlist ahead of the others'],
      ['pause', 'Pause the currently playing song'],
      ['resume', 'Resume the paused song'],
      ['unpause', 'Resume the paused song (same as /resume)'],
      ['previous', 'Play the previous song again'],
      ['skip', 'Skip the currently playing song'],
      ['skipto', 'Skip to a song in the queue'],
      ['seek', 'Jump to a time or chapter of the current song'],
      ['stop', 'Stop playback and clear the queue'],
      ['nowplaying', 'Show the currently playing song and its progress'],
      ['queue', 'Show the songs in the queue'],
      ['remove', 'Remove a song from the queue'],
      ['move', 'Move a song to another queue position'],
      ['shuffle', 'Shuffle the queue'],
      ['loop', 'Repeat the current song or the whole queue'],
      ['autoplay', 'Keep playing songs like the last one once the queue ends'],
      ['clear', 'Remove every song from the queue, keeping the current one'],
      ['ping', 'Check that Saturn responds'],
      ['health', 'Show how Saturn is running'],
      ['help', 'Show what Saturn can do and how to start'],
    ]);
  });

  it('makes every command guild-only', () => {
    for (const definition of COMMAND_DEFINITIONS) {
      expect(definition.contexts).toEqual([InteractionContextType.Guild]);
    }
  });

  it.each(['play', 'playnext'] as const)('requires the %s query option', (command) => {
    expect(optionsOf(command)).toEqual([
      expect.objectContaining({
        autocomplete: true,
        description: 'A YouTube video or playlist link, or what to search for',
        max_length: 300,
        name: 'query',
        required: true,
        type: ApplicationCommandOptionType.String,
      }),
    ]);
  });

  it('takes a time or chapter to seek to, with suggestions', () => {
    expect(optionsOf('seek')).toEqual([
      expect.objectContaining({
        autocomplete: true,
        description: 'A time like 1:23, or a chapter',
        max_length: 100,
        name: 'position',
        required: true,
        type: ApplicationCommandOptionType.String,
      }),
    ]);
  });

  it('offers autoplay on and off as choices', () => {
    expect(optionsOf('autoplay')).toEqual([
      expect.objectContaining({
        choices: [
          { name: 'On', value: 'on' },
          { name: 'Off', value: 'off' },
        ],
        name: 'mode',
        required: true,
        type: ApplicationCommandOptionType.String,
      }),
    ]);
  });

  it('offers each loop mode as a choice', () => {
    expect(optionsOf('loop')).toEqual([
      expect.objectContaining({
        choices: [
          { name: 'Off', value: 'off' },
          { name: 'Current song', value: 'track' },
          { name: 'Whole queue', value: 'queue' },
        ],
        name: 'mode',
        required: true,
        type: ApplicationCommandOptionType.String,
      }),
    ]);
  });

  it.each([
    ['remove', 'position'],
    ['skipto', 'position'],
    ['move', 'from'],
  ] as const)(
    'takes the queued song to %s by name or position, with suggestions',
    (command, name) => {
      expect(optionsOf(command)?.[0]).toMatchObject({
        autocomplete: true,
        max_length: 100,
        name,
        required: true,
        type: ApplicationCommandOptionType.String,
      });
    },
  );

  it('requires a new position within the queue limit to move a song to', () => {
    expect(optionsOf('move')?.[1]).toMatchObject({
      max_value: 100,
      min_value: 1,
      name: 'to',
      required: true,
      type: ApplicationCommandOptionType.Integer,
    });
  });

  it('offers playing a message from its Apps menu, in servers only', () => {
    expect(MESSAGE_COMMAND_DEFINITIONS).toEqual([
      {
        contexts: [InteractionContextType.Guild],
        name: 'Play in Saturn',
        type: ApplicationCommandType.Message,
      },
    ]);
  });

  it('accepts an optional queue page', () => {
    expect(optionsOf('queue')).toEqual([
      expect.objectContaining({
        min_value: 1,
        name: 'page',
        required: false,
        type: ApplicationCommandOptionType.Integer,
      }),
    ]);
  });
});

describe(CommandRegistry, () => {
  it('pairs each definition with its handler', async () => {
    const registry = new CommandRegistry(COMMAND_DEFINITIONS, handlers());

    expect(registry.definitions).toEqual(COMMAND_DEFINITIONS);
    expect(registry.get('play')).toMatchObject({ defer: true, definition: { name: 'play' } });
    expect(await registry.get('ping')?.execute(undefined as never)).toEqual({
      content: 'ping',
    });
    expect(registry.get('unknown')).toBeUndefined();
  });

  it('rejects duplicate definitions', () => {
    const [play] = COMMAND_DEFINITIONS;
    if (play === undefined) throw new Error('missing play definition');

    expect(() => new CommandRegistry([play, play], handlers())).toThrow(
      'Duplicate command definition "play"',
    );
  });

  it('pairs each message command with its handler, apart from the slash commands', async () => {
    const registry = new CommandRegistry(COMMAND_DEFINITIONS, handlers(), messageCommands());

    expect(registry.messageCommand(PLAY_MESSAGE_COMMAND)).toMatchObject({
      defer: true,
      definition: { name: PLAY_MESSAGE_COMMAND },
    });
    expect(
      await registry.messageCommand(PLAY_MESSAGE_COMMAND)?.execute(undefined as never),
    ).toEqual({ content: 'menu' });
    expect(registry.messageCommand('play')).toBeUndefined();
    expect(registry.get(PLAY_MESSAGE_COMMAND)).toBeUndefined();
  });

  it('rejects duplicate message command definitions', () => {
    const [play] = MESSAGE_COMMAND_DEFINITIONS;
    if (play === undefined) throw new Error('missing message command definition');

    expect(
      () => new CommandRegistry(COMMAND_DEFINITIONS, handlers(), messageCommands([play, play])),
    ).toThrow(`Duplicate command definition "${PLAY_MESSAGE_COMMAND}"`);
  });

  it('overwrites the application commands with every definition', async () => {
    const registry = new CommandRegistry(COMMAND_DEFINITIONS, handlers(), messageCommands());
    const calls: unknown[] = [];

    await registry.sync({
      set: (commands) => {
        calls.push(commands);
        return Promise.resolve();
      },
    });

    expect(calls).toEqual([[...COMMAND_DEFINITIONS, ...MESSAGE_COMMAND_DEFINITIONS]]);
  });

  it('registers only the slash commands when given no message commands', () => {
    expect(new CommandRegistry(COMMAND_DEFINITIONS, handlers()).definitions).toEqual(
      COMMAND_DEFINITIONS,
    );
  });
});
