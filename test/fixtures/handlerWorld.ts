import { ComponentType, MessageFlags } from 'discord.js';
import type { APISelectMenuOption } from 'discord.js';

import { PlaybackService } from '../../src/application/music/PlaybackService.ts';
import { PlayerRegistry } from '../../src/application/music/PlayerRegistry.ts';
import { SearchCompletions } from '../../src/application/music/SearchCompletions.ts';
import {
  COMMAND_DEFINITIONS,
  MESSAGE_COMMAND_DEFINITIONS,
} from '../../src/infrastructure/discord/commands/commandDefinitions.ts';
import type { CommandName } from '../../src/infrastructure/discord/commands/commandDefinitions.ts';
import type { CommandHandler } from '../../src/infrastructure/discord/commands/CommandHandler.ts';
import { CommandRegistry } from '../../src/infrastructure/discord/commands/CommandRegistry.ts';
import { createCommandHandlers } from '../../src/infrastructure/discord/commands/createCommandHandlers.ts';
import { createMessageCommandHandlers } from '../../src/infrastructure/discord/commands/createMessageCommandHandlers.ts';
import { InteractionHandler } from '../../src/infrastructure/discord/interactions/InteractionHandler.ts';
import { PlayerCardPresenter } from '../../src/infrastructure/discord/presenters/PlayerCardPresenter.ts';
import type { CardPayload } from '../../src/infrastructure/discord/views/components.ts';
import { nodes } from './cards.ts';
import { FakeResolver, FakeVoiceConnector, RecordingLogger, trackUrl } from './fakes.ts';
import {
  FakeCardChannel,
  FakeCommandInteraction,
  FakeSelectInteraction,
  GUILD_ID,
  HEALTH,
  TEXT_CHANNEL_ID,
} from './interactions.ts';
import type { ResponseCall } from './interactions.ts';

export const EPHEMERAL = MessageFlags.Ephemeral;

export const COMPONENTS_V2 = MessageFlags.IsComponentsV2;

export const ALTERNATIVES = [
  { artist: 'Rick Astley', durationMs: 61_000, title: 'Other', url: trackUrl('zzzzzzzzzzz') },
  { artist: undefined, durationMs: 0, title: 'Live one', url: trackUrl('yyyyyyyyyyy') },
];

export const OTHER_USER_ID = '100000000000000002';

export const STALE_CONTROL =
  'This control is out of date. Use the latest player card or a slash command';

export interface HandlerWorld {
  readonly cards: PlayerCardPresenter;
  readonly channel: FakeCardChannel;
  readonly handler: InteractionHandler;
  readonly handlers: Record<CommandName, CommandHandler>;
  readonly logger: RecordingLogger;
  readonly playback: PlaybackService;
  readonly recorded: string[];
  readonly registry: PlayerRegistry;
  readonly resolver: FakeResolver;
  readonly voice: FakeVoiceConnector;
}

interface SentComponent {
  readonly custom_id: string;
  readonly options?: readonly APISelectMenuOption[];
  readonly type: ComponentType;
}

export function componentOf(
  response: ResponseCall | undefined,
  type: ComponentType,
): SentComponent {
  const { components = [] } =
    response !== undefined && 'options' in response
      ? (response.options as Partial<CardPayload>)
      : {};
  const found = nodes({ components }).find((item) => item.type === type);
  if (found === undefined) throw new Error(`no component of type ${type}`);
  return found as SentComponent;
}

export function handlerWorld(): HandlerWorld {
  const resolver: FakeResolver = new FakeResolver();
  const voice: FakeVoiceConnector = new FakeVoiceConnector();
  const logger: RecordingLogger = new RecordingLogger();
  const channel: FakeCardChannel = new FakeCardChannel();
  const cards: PlayerCardPresenter = new PlayerCardPresenter({
    channels: (id) => (id === TEXT_CHANNEL_ID ? channel : undefined),
    logger,
    playback: {
      nowPlaying: (guildId) => playback.nowPlaying(guildId),
      upcoming: (guildId) => playback.upcoming(guildId),
    },
    updateDelayMs: 0,
  });
  const registry: PlayerRegistry = new PlayerRegistry({
    logger,
    observers: [cards],
    resolver,
    suggester: resolver,
    voice,
  });
  const playback = new PlaybackService(registry, resolver);
  const recorded: string[] = [];
  const handlers: Record<CommandName, CommandHandler> = {
    ...createCommandHandlers({
      cards,
      completions: new SearchCompletions({ completer: resolver, logger }),
      definitions: COMMAND_DEFINITIONS,
      health: HEALTH,
      playback,
    }),
  };
  const handler: InteractionHandler = new InteractionHandler({
    cards,
    commands: new CommandRegistry(COMMAND_DEFINITIONS, handlers, {
      definitions: MESSAGE_COMMAND_DEFINITIONS,
      handlers: createMessageCommandHandlers({ cards, links: resolver, playback }),
    }),
    logger,
    metrics: {
      recordCommand: (name) => {
        recorded.push(name);
      },
    },
    playback,
  });
  return {
    cards,
    channel,
    handler,
    handlers,
    logger,
    playback,
    recorded,
    registry,
    resolver,
    voice,
  };
}

export function optionsOf(response: ResponseCall | undefined): string {
  return response !== undefined && 'options' in response ? JSON.stringify(response.options) : '';
}

export function pick(
  from: ResponseCall | undefined,
  value: string,
  ephemeral = false,
): FakeSelectInteraction {
  const { custom_id: customId, options = [] } = componentOf(from, ComponentType.StringSelect);
  return new FakeSelectInteraction(customId, [value], { ephemeral, options });
}

export function playInteraction(id = 'aaaaaaaaaaa', guildId = GUILD_ID): FakeCommandInteraction {
  return new FakeCommandInteraction('play', { guildId, options: { query: trackUrl(id) } });
}
