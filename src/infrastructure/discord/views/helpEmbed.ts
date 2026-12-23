import type { APIEmbed } from 'discord.js';

import type { BotProfile } from '../BotProfile.ts';
import { PLAY_MESSAGE_COMMAND } from '../commands/commandDefinitions.ts';
import type { CommandDefinition, CommandName } from '../commands/commandDefinitions.ts';
import { standardEmbed } from './standardEmbed.ts';

interface HelpSection {
  readonly commands: readonly CommandName[];
  readonly title: string;
}

const HELP_SECTIONS: readonly HelpSection[] = [
  { commands: ['play', 'playnext'], title: 'Start music' },
  {
    commands: ['pause', 'resume', 'skip', 'previous', 'skipto', 'seek', 'stop'],
    title: 'Control playback',
  },
  {
    commands: ['nowplaying', 'queue', 'remove', 'move', 'shuffle', 'loop', 'autoplay', 'clear'],
    title: 'Queue',
  },
  { commands: ['help', 'ping', 'health'], title: 'Saturn' },
];

const HELP_ALIASES: Readonly<Partial<Record<CommandName, CommandName>>> = { resume: 'unpause' };

const HELP_INTRO =
  'Start with `/play` and a song name or a YouTube link, or pick ' +
  `**Apps → ${PLAY_MESSAGE_COMMAND}** on a message with a YouTube link. Only members in my ` +
  "voice channel can control playback, with these commands or the player card's buttons.";

export function helpEmbed(bot: BotProfile, definitions: readonly CommandDefinition[]): APIEmbed {
  const byName = new Map(definitions.map((definition) => [definition.name, definition]));
  const listed = new Set<CommandName>();
  const line = (name: CommandName): string[] => {
    const definition = byName.get(name);
    if (definition === undefined) return [];
    listed.add(name);
    const alias = HELP_ALIASES[name];
    if (alias === undefined || !byName.has(alias)) {
      return [`\`/${name}\` · ${definition.description}`];
    }
    listed.add(alias);
    return [`\`/${name}\` or \`/${alias}\` · ${definition.description}`];
  };
  const fields = HELP_SECTIONS.map(({ commands, title }) => ({
    name: title,
    value: commands.flatMap((name) => line(name)).join('\n'),
  }));
  const rest = definitions
    .filter(({ name }) => !listed.has(name))
    .flatMap(({ name }) => line(name));
  if (rest.length > 0) fields.push({ name: 'More', value: rest.join('\n') });
  return {
    ...standardEmbed(bot, HELP_INTRO),
    fields: fields.filter(({ value }) => value.length > 0),
  };
}
