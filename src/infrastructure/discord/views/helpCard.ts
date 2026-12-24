import { PLAY_MESSAGE_COMMAND } from '../commands/commandDefinitions.ts';
import type { CommandDefinition, CommandName } from '../commands/commandDefinitions.ts';
import { card, divider, text } from './components.ts';
import type { CardPayload } from './components.ts';
import { COLORS } from './theme.ts';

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

export function helpCard(definitions: readonly CommandDefinition[]): CardPayload {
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
  const sections = HELP_SECTIONS.map(({ commands, title }) => ({
    lines: commands.flatMap((name) => line(name)),
    title,
  }));
  const rest = definitions
    .filter(({ name }) => !listed.has(name))
    .flatMap(({ name }) => line(name));
  sections.push({ lines: rest, title: 'More' });
  return card(COLORS.standard, [
    text(`### 🪐 Saturn\n${HELP_INTRO}`),
    divider(),
    ...sections
      .filter(({ lines }) => lines.length > 0)
      .map(({ lines, title }) => text([`**${title}**`, ...lines].join('\n'))),
  ]);
}
