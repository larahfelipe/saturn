import type { APIActionRowComponent, APIComponentInMessageActionRow, APIEmbed } from 'discord.js';

import type { NowPlaying, Withdrawal } from '../../application/music/GuildPlayer.ts';
import type { PlaybackService } from '../../application/music/PlaybackService.ts';
import type { SearchCompletions } from '../../application/music/SearchCompletions.ts';
import type { LinkFinder } from '../../application/ports/TrackResolver.ts';
import { isLoopMode } from '../../domain/music/LoopMode.ts';
import type { LoopMode } from '../../domain/music/LoopMode.ts';
import type { Track, TrackChapter } from '../../domain/music/Track.ts';
import { MAX_QUERY_LENGTH, PLAY_MESSAGE_COMMAND } from './commandDefinitions.ts';
import type { CommandDefinition, CommandName, MessageCommandName } from './commandDefinitions.ts';
import { LOOP_MESSAGES } from './copy/loopText.ts';
import {
  ALREADY_PAUSED_MESSAGE,
  AUTOPLAY_MESSAGES,
  CONTROL_FAILED_MESSAGE,
  CONTROL_MESSAGES,
  EMPTY_QUEUE_MESSAGE,
  IDLE_MESSAGE,
  missingOptionMessage,
  NO_LINK_MESSAGE,
  NOT_IN_VOICE_CHANNEL_MESSAGE,
  NOT_PAUSED_MESSAGE,
  PONG_MESSAGE,
  POSITION_HINT,
  queryTooLongMessage,
  QUEUE_CLEARED_MESSAGE,
  QUEUE_SHUFFLED_MESSAGE,
  SWAP_PROMPT,
} from './copy/messages.ts';
import { movedMessage, removedMessage, skippedToMessage } from './copy/trackMessages.ts';
import type { SessionAction } from './customIds/playerCustomId.ts';
import { truncate } from './format/text.ts';
import { formatDuration, parsePosition } from './format/time.ts';
import { healthEmbed } from './healthPanel.ts';
import type { HealthSource } from './healthPanel.ts';
import type { CardClaim, EndedSession, PlayerCardPresenter } from './PlayerCardPresenter.ts';
import { queuePageRows } from './queuePanel.ts';
import {
  nowPlayingEmbed,
  nowPlayingProgressEmbed,
  playlistEmbed,
  queuedEmbed,
  queueEmbed,
  queuePages,
  standardEmbed,
} from './replies.ts';
import type { BotProfile } from './replies.ts';
import { alternativeOption, requestRows } from './requestPanel.ts';

/** A choice Discord shows under an option as a member types it. */
export interface AutocompleteChoice {
  readonly name: string;
  readonly value: string;
}

export interface AutocompleteContext {
  readonly guildId: string;
  /** The option the member is typing, with what they typed so far. */
  readonly option: { readonly name: string; readonly value: string };
  readonly userId: string;
}

export interface CommandContext extends CommandOrigin {
  readonly integerOption: (name: string) => number | undefined;
  readonly option: (name: string) => string | undefined;
}

export interface CommandDependencies extends ControlDependencies {
  readonly bot: () => BotProfile;
  readonly completions: Pick<SearchCompletions, 'complete'>;
  readonly definitions: readonly CommandDefinition[];
  readonly health: HealthSource;
}

export interface CommandHandler extends CommandRunner<CommandContext> {
  /** Choices for the option a member is typing. */
  autocomplete?(
    context: AutocompleteContext,
  ): Promise<readonly AutocompleteChoice[]> | readonly AutocompleteChoice[];
}

export interface CommandOrigin extends ControlContext {
  /** The text channel the command was used in. */
  readonly channelId: string | undefined;
}

export interface CommandRunner<Context> {
  readonly defer?: boolean;
  execute(context: Context): Promise<Reply> | Reply;
  /** Refuses the command before it is deferred, so the reply can be private. Must not do I/O. */
  refuse?(context: Context): Reply | undefined;
}

/** A playback change a member can make with a command or a player card button. */
export type Control =
  | { readonly enabled: boolean; readonly kind: 'autoplay' }
  | { readonly kind: 'loop'; readonly mode: LoopMode }
  | { readonly kind: 'pause' | 'previous' | 'resume' | 'shuffle' | 'skip' | 'stop' }
  | { readonly kind: 'seek'; readonly positionMs: number };

export interface ControlContext {
  readonly guildId: string;
  readonly userId: string;
  readonly voiceChannelId: string | undefined;
}

export interface ControlDependencies {
  readonly cards: PlayerCardPresenter;
  readonly playback: PlaybackService;
}

export interface MessageCommandContext extends CommandOrigin {
  /** The message's text, a message it forwards, and their embeds' links and text. */
  readonly text: string;
}

export interface MessageCommandDependencies extends ControlDependencies {
  readonly links: LinkFinder;
}

export type MessageCommandHandler = CommandRunner<MessageCommandContext>;

/** Discord's limits on autocomplete choices. */
const MAX_CHOICES = 25;
const MAX_CHOICE_LENGTH = 100;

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
}

/** The chapters whose title or time contains what the member typed, as times to jump to. */
export function chapterChoices(
  chapters: readonly TrackChapter[],
  typed: string,
): AutocompleteChoice[] {
  return chaptersMatching(chapters, typed)
    .slice(0, MAX_CHOICES)
    .map(({ startMs, title }) => {
      const time = formatDuration(startMs);
      const name = title.length === 0 ? time : `${time} · ${title}`;
      return { name: truncate(name, MAX_CHOICE_LENGTH), value: time };
    });
}

export function controlMessage(control: Control): string {
  switch (control.kind) {
    case 'autoplay': {
      return AUTOPLAY_MESSAGES[control.enabled ? 'on' : 'off'];
    }
    case 'loop': {
      return LOOP_MESSAGES[control.mode];
    }
    case 'pause':
    case 'previous':
    case 'resume':
    case 'skip':
    case 'stop': {
      return CONTROL_MESSAGES[control.kind];
    }
    case 'seek': {
      return `Jumped to ${formatDuration(control.positionMs)} ⏩`;
    }
    case 'shuffle': {
      return QUEUE_SHUFFLED_MESSAGE;
    }
  }
}

export function createCommandHandlers(
  dependencies: CommandDependencies,
): Readonly<Record<CommandName, CommandHandler>> {
  const { bot, cards, completions, definitions, health, playback } = dependencies;

  const control = (value: Control): CommandHandler => ({
    execute: ({ guildId, userId, voiceChannelId }) => {
      const before = playback.nowPlaying(guildId);
      if (!runControl(dependencies, value, { guildId, userId, voiceChannelId })) {
        return privately(unchangedMessage(value, playback.nowPlaying(guildId)));
      }
      const redundant = redundantMessage(value, before);
      return redundant === undefined ? { content: controlMessage(value) } : privately(redundant);
    },
  });

  const queueChanged = (description: string): Reply => ({
    embeds: [standardEmbed(bot(), description)],
  });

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
    autoplay: {
      execute: (context) => {
        const mode = context.option('mode');
        if (mode !== 'on' && mode !== 'off') return missingOption('autoplay mode');
        return control({ enabled: mode === 'on', kind: 'autoplay' }).execute(context);
      },
    },
    clear: {
      execute: ({ guildId, voiceChannelId }) =>
        playback.clear(guildId, voiceChannelId) > 0
          ? { content: QUEUE_CLEARED_MESSAGE }
          : privately(EMPTY_QUEUE_MESSAGE),
    },
    health: {
      execute: ({ voiceChannelId }) => ({
        embeds: [healthEmbed(bot(), health, voiceChannelId)],
      }),
    },
    help: { execute: () => ({ embeds: [helpEmbed(bot(), definitions)] }) },
    loop: {
      execute: (context) => {
        const mode = context.option('mode');
        if (mode === undefined || !isLoopMode(mode)) return missingOption('loop mode');
        return control({ kind: 'loop', mode }).execute(context);
      },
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
    pause: control({ kind: 'pause' }),
    ping: { execute: () => ({ content: PONG_MESSAGE }) },
    play: play(false),
    playnext: play(true),
    previous: control({ kind: 'previous' }),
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
    resume: control({ kind: 'resume' }),
    seek: {
      autocomplete: ({ guildId, option }) =>
        chapterChoices(playback.nowPlaying(guildId)?.track.chapters ?? [], option.value),
      execute: (context) => {
        const text = context.option('position');
        if (text === undefined) return missingOption('position');
        const chapters = playback.nowPlaying(context.guildId)?.track.chapters ?? [];
        const positionMs = parsePosition(text) ?? chaptersMatching(chapters, text)[0]?.startMs;
        if (positionMs === undefined) return privately(POSITION_HINT);
        return control({ kind: 'seek', positionMs }).execute(context);
      },
    },
    shuffle: control({ kind: 'shuffle' }),
    skip: control({ kind: 'skip' }),
    skipto: {
      execute: ({ guildId, integerOption, voiceChannelId }) => {
        const position = integerOption('position');
        if (position === undefined) return missingOption('position');
        const track = playback.skipTo(guildId, voiceChannelId, position);
        return queueChanged(skippedToMessage(track));
      },
    },
    stop: control({ kind: 'stop' }),
    unpause: control({ kind: 'resume' }),
  };
}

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

export function privately(content: string): Reply {
  return { content, ephemeral: true };
}

/**
 * The text as typed first, so sending it unchanged stays one key away, then
 * the completions. Text too long for a choice is left out rather than cut.
 */
export function queryChoices(typed: string, completions: readonly string[]): AutocompleteChoice[] {
  const seen = new Set<string>();
  const choices: AutocompleteChoice[] = [];
  for (const value of [typed, ...completions]) {
    const key = value.toLowerCase();
    if (value.length === 0 || value.length > MAX_CHOICE_LENGTH || seen.has(key)) continue;
    seen.add(key);
    choices.push({ name: value, value });
    if (choices.length === MAX_CHOICES) break;
  }
  return choices;
}

export function queueReply(
  bot: BotProfile,
  playback: PlaybackService,
  guildId: string,
  page = 1,
): Reply {
  const current = playback.nowPlaying(guildId);
  if (current === undefined) return { content: EMPTY_QUEUE_MESSAGE };
  const upcoming = playback.upcoming(guildId);
  const { pages, shown } = queuePages(upcoming.length, page);
  const embeds = [queueEmbed(bot, current, upcoming, shown)];
  return pages > 1 ? { components: queuePageRows(guildId, shown, pages), embeds } : { embeds };
}

/** Pausing a paused song and resuming a playing one succeed without changing anything. */
export function redundantMessage(
  control: Control,
  before: NowPlaying | undefined,
): string | undefined {
  if (before === undefined) return undefined;
  if (control.kind === 'pause' && before.paused) return ALREADY_PAUSED_MESSAGE;
  if (control.kind === 'resume' && !before.paused) return NOT_PAUSED_MESSAGE;
  return undefined;
}

export async function restartSession(
  { cards, playback }: ControlDependencies,
  { channelId, guildId, userId, voiceChannelId }: CommandOrigin,
  { last, played }: EndedSession,
  action: SessionAction,
): Promise<Reply> {
  let track: Track;
  if (action === 'replay') {
    ({ track } = await playback.replay({
      guildId,
      requestedBy: userId,
      tracks: played,
      voiceChannelId,
    }));
  } else {
    track = await playback.startRadio({
      guildId,
      played,
      requestedBy: userId,
      seed: last,
      voiceChannelId,
    });
  }
  if (channelId !== undefined) cards.useChannel(guildId, channelId);
  const card = cards.claim(guildId);
  return { ...(card !== undefined && { card }), embeds: [nowPlayingEmbed(track)] };
}

/** Applies a control for a member and credits them on the player card. */
export function runControl(
  { cards, playback }: ControlDependencies,
  control: Control,
  { guildId, userId, voiceChannelId }: ControlContext,
): boolean {
  switch (control.kind) {
    case 'autoplay': {
      return cards.attribute(guildId, { ...control, userId }, () =>
        playback.autoplay(guildId, voiceChannelId, control.enabled, userId),
      );
    }
    case 'loop': {
      return cards.attribute(guildId, { ...control, userId }, () =>
        playback.loop(guildId, voiceChannelId, control.mode),
      );
    }
    case 'pause': {
      return cards.attribute(guildId, { kind: 'pause', userId }, () =>
        playback.pause(guildId, voiceChannelId),
      );
    }
    case 'previous': {
      return cards.attribute(guildId, { kind: 'previous', userId }, () =>
        playback.previous(guildId, voiceChannelId),
      );
    }
    case 'resume': {
      return cards.attribute(guildId, { kind: 'resume', userId }, () =>
        playback.resume(guildId, voiceChannelId),
      );
    }
    case 'seek': {
      return cards.attribute(guildId, { ...control, userId }, () =>
        playback.seek(guildId, voiceChannelId, control.positionMs),
      );
    }
    case 'shuffle': {
      return cards.attribute(
        guildId,
        { kind: 'shuffle', userId },
        () => playback.shuffle(guildId, voiceChannelId) > 0,
      );
    }
    case 'skip': {
      const skip = (): boolean => playback.skip(guildId, voiceChannelId);
      const track = playback.nowPlaying(guildId)?.track;
      return track === undefined
        ? skip()
        : cards.attribute(guildId, { kind: 'skip', track, userId }, skip);
    }
    case 'stop': {
      return cards.attribute(guildId, { kind: 'stop', userId }, () =>
        playback.stop(guildId, voiceChannelId),
      );
    }
  }
}

export function unchangedMessage(control: Control, current: NowPlaying | undefined): string {
  if (control.kind === 'shuffle') return EMPTY_QUEUE_MESSAGE;
  return current === undefined ? IDLE_MESSAGE : CONTROL_FAILED_MESSAGE;
}

/** Withdraws a request for its requester, credited on the player card when it was playing. */
export function withdrawRequest(
  { cards, playback }: ControlDependencies,
  requestId: string,
  { guildId, userId, voiceChannelId }: ControlContext,
): Withdrawal {
  const withdraw = (): Withdrawal => playback.withdraw(guildId, voiceChannelId, requestId, userId);
  const track = playback.nowPlaying(guildId)?.track;
  if (track === undefined) return withdraw();
  return cards.attribute(
    guildId,
    { kind: 'skip', track, userId },
    withdraw,
    ({ playing }) => playing,
  );
}

function chaptersMatching(chapters: readonly TrackChapter[], text: string): TrackChapter[] {
  const needle = text.trim().toLowerCase();
  return chapters.filter(
    ({ startMs, title }) =>
      title.toLowerCase().includes(needle) || formatDuration(startMs).startsWith(needle),
  );
}

function missingOption(name: string): Reply {
  return privately(missingOptionMessage(name));
}

async function queueRequest(
  { cards, playback }: ControlDependencies,
  { channelId, guildId, userId, voiceChannelId }: CommandOrigin,
  query: string,
  next: boolean,
): Promise<Reply> {
  const result = await playback.play({ guildId, next, query, requestedBy: userId, voiceChannelId });
  if (channelId !== undefined) cards.useChannel(guildId, channelId);
  if (result.playlist !== undefined) {
    if (result.status === 'queued') {
      return { embeds: [playlistEmbed(result.track, result.playlist, result)] };
    }
    const card = cards.claim(guildId);
    return {
      ...(card !== undefined && { card }),
      embeds: [nowPlayingEmbed(result.track)],
      followUp: { embeds: [playlistEmbed(result.track, result.playlist)] },
    };
  }
  const { alternatives, requestId } = result;
  const options = alternatives.map((alternative) => alternativeOption(alternative));
  if (result.status === 'queued') {
    return {
      components: requestRows({ guildId, options, requestId, undo: true }),
      embeds: [queuedEmbed(result.track, result.position, result.startsInMs)],
    };
  }
  const card = cards.claim(guildId);
  const followUp: Reply = {
    components: requestRows({ guildId, options, requestId, undo: false }),
    content: SWAP_PROMPT,
    ephemeral: true,
  };
  return {
    ...(card !== undefined && { card }),
    embeds: [nowPlayingEmbed(result.track)],
    ...(options.length > 0 && { followUp }),
  };
}

function refuseOutsideVoice({ voiceChannelId }: CommandOrigin): Reply | undefined {
  return voiceChannelId === undefined ? privately(NOT_IN_VOICE_CHANNEL_MESSAGE) : undefined;
}
