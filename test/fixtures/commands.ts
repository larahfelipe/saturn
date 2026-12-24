import { ComponentType } from 'discord.js';
import { expect } from 'vitest';

import { PlaybackService } from '../../src/application/music/PlaybackService.ts';
import { PlayerRegistry } from '../../src/application/music/PlayerRegistry.ts';
import { COMMAND_DEFINITIONS } from '../../src/infrastructure/discord/commands/commandDefinitions.ts';
import type {
  CommandContext,
  CommandDependencies,
  CommandHandlers,
} from '../../src/infrastructure/discord/commands/CommandHandler.ts';
import { PlayerCardPresenter } from '../../src/infrastructure/discord/presenters/PlayerCardPresenter.ts';
import type { Reply } from '../../src/infrastructure/discord/Reply.ts';
import { nodes, texts } from './cards.ts';
import { FakeResolver, FakeVoiceConnector, RecordingLogger, trackUrl } from './fakes.ts';
import {
  FakeCardChannel,
  FakeCardMessage,
  GUILD_ID,
  HEALTH,
  TEXT_CHANNEL_ID,
} from './interactions.ts';

export const COMPLETIONS = {
  complete: (query: string): Promise<readonly string[]> =>
    Promise.resolve([`${query} lyrics`, query.toUpperCase(), `${query} live`]),
};
export const PLAYLIST_URL =
  'https://www.youtube.com/playlist?list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI';

export interface CommandWorld {
  readonly cards: PlayerCardPresenter;
  readonly channel: FakeCardChannel;
  readonly dependencies: CommandDependencies;
  readonly playback: PlaybackService;
  readonly registry: PlayerRegistry;
  readonly resolver: FakeResolver;
  readonly voice: FakeVoiceConnector;
}

export interface ContextOverrides extends Partial<CommandContext> {
  readonly integers?: Readonly<Record<string, number>>;
  readonly query?: string;
  readonly strings?: Readonly<Record<string, string>>;
}

export function anyRequestId(action: 'swap' | 'undo'): string {
  const pattern = new RegExp(String.raw`^request:${action}:${GUILD_ID}:[\da-f-]{36}$`);
  return expect.stringMatching(pattern) as string;
}

export function commandWorld(): CommandWorld {
  const channel = new FakeCardChannel();
  const cards = new PlayerCardPresenter({
    channels: (id) => (id === TEXT_CHANNEL_ID ? channel : undefined),
    logger: new RecordingLogger(),
    playback: {
      nowPlaying: (guildId) => playback.nowPlaying(guildId),
      upcoming: (guildId) => playback.upcoming(guildId),
    },
    updateDelayMs: 0,
  });
  const resolver = new FakeResolver();
  const voice = new FakeVoiceConnector();
  const registry = new PlayerRegistry({
    logger: new RecordingLogger(),
    observers: [cards],
    resolver,
    suggester: resolver,
    voice,
  });
  const playback: PlaybackService = new PlaybackService(registry, resolver);
  const dependencies = {
    cards,
    completions: COMPLETIONS,
    definitions: COMMAND_DEFINITIONS,
    health: HEALTH,
    playback,
  };
  return { cards, channel, dependencies, playback, registry, resolver, voice };
}

export function contents(reply: Reply): string {
  return JSON.stringify(reply.card?.payload);
}

export function context(overrides: ContextOverrides = {}): CommandContext {
  const { integers = {}, query = trackUrl('aaaaaaaaaaa'), strings = {}, ...rest } = overrides;
  return {
    channelId: TEXT_CHANNEL_ID,
    guildId: GUILD_ID,
    integerOption: (name) => integers[name],
    option: (name) => (name === 'query' ? query : strings[name]),
    userId: '42',
    voiceChannelId: 'voice-1',
    ...rest,
  };
}

export async function playAndReply(
  handlers: Pick<CommandHandlers, 'play'>,
): Promise<FakeCardMessage> {
  const reply = await handlers.play.execute(context());
  const message = new FakeCardMessage('reply', reply.card?.payload);
  reply.card?.settle(message);
  return message;
}

export function upcomingIds(playback: PlaybackService): string[] {
  return playback.upcoming(GUILD_ID).map(({ id }) => id);
}

/** The buttons and menus of the reply's card. */
export function viewControls(reply: Reply): ReturnType<typeof nodes> {
  return nodes(reply.view ?? { components: [] }).filter(
    ({ type }) => type === ComponentType.Button || type === ComponentType.StringSelect,
  );
}

export function viewText(reply: Omit<Reply, 'card' | 'followUp'> | undefined): string {
  return reply?.view === undefined ? '' : texts(reply.view).join('\n');
}
