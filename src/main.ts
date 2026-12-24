import type { Ytdl } from '@distube/ytdl-core';

import { PlaybackService } from './application/music/PlaybackService.ts';
import { PlayerRegistry } from './application/music/PlayerRegistry.ts';
import { SearchCompletions } from './application/music/SearchCompletions.ts';
import { ConfigurationError, loadConfig } from './config/environment.ts';
import type { Config } from './config/environment.ts';
import { prepareAudioResources } from './infrastructure/audio/DiscordAudioSession.ts';
import { verifyFfmpeg } from './infrastructure/audio/ffmpeg.ts';
import { VoiceConnectionManager } from './infrastructure/audio/VoiceConnectionManager.ts';
import {
  COMMAND_DEFINITIONS,
  MESSAGE_COMMAND_DEFINITIONS,
} from './infrastructure/discord/commands/commandDefinitions.ts';
import { CommandRegistry } from './infrastructure/discord/commands/CommandRegistry.ts';
import { createCommandHandlers } from './infrastructure/discord/commands/createCommandHandlers.ts';
import { createMessageCommandHandlers } from './infrastructure/discord/commands/createMessageCommandHandlers.ts';
import { DiscordClient } from './infrastructure/discord/DiscordClient.ts';
import { InteractionHandler } from './infrastructure/discord/interactions/InteractionHandler.ts';
import { PlayerCardPresenter } from './infrastructure/discord/presenters/PlayerCardPresenter.ts';
import { postWelcome } from './infrastructure/discord/presenters/postWelcome.ts';
import { VoiceStatusPresenter } from './infrastructure/discord/presenters/VoiceStatusPresenter.ts';
import { createLogger, flushLogger } from './infrastructure/logging/logger.ts';
import { Metrics } from './infrastructure/metrics/Metrics.ts';
import { MetricsServer } from './infrastructure/metrics/MetricsServer.ts';
import {
  createYouTubeClient,
  YouTubeCookieError,
} from './infrastructure/youtube/createYouTubeClient.ts';
import { measureYouTubeClient } from './infrastructure/youtube/measureYouTubeClient.ts';
import { YouTubeTrackResolver } from './infrastructure/youtube/YouTubeTrackResolver.ts';
import { GracefulShutdown } from './lifecycle/GracefulShutdown.ts';

const METRICS_PORT = 8080;

interface Setup {
  readonly config: Config;
  readonly youtube: Ytdl;
}

async function configure(): Promise<Setup | undefined> {
  try {
    const config = loadConfig(process.env);
    return { config, youtube: await createYouTubeClient(config.youtubeCookieFile) };
  } catch (error) {
    if (!(error instanceof ConfigurationError || error instanceof YouTubeCookieError)) throw error;
    createLogger('production').error({ err: error }, 'invalid configuration');
    return undefined;
  }
}

async function main(): Promise<void> {
  const setup = await configure();
  if (setup === undefined) {
    process.exitCode = 1;
    return;
  }
  const startedAt = new Date();
  const { config, youtube } = setup;
  const logger = createLogger(config.environment);
  if (config.youtubeCookieFile !== undefined) logger.info({}, 'youtube cookie loaded');

  const discord = new DiscordClient({
    activityStatus: config.activityStatus,
    logger,
    token: config.botToken,
  });
  const metrics = new Metrics({
    activePlayers: (): number => registry.activeCount(),
    commands: [...COMMAND_DEFINITIONS, ...MESSAGE_COMMAND_DEFINITIONS].map(({ name }) => name),
    gateway: discord,
  });
  discord.onGatewayReconnecting(() => {
    metrics.gatewayReconnecting();
  });
  const cards = new PlayerCardPresenter({
    channels: (channelId) => discord.textChannel(channelId),
    logger,
    playback: {
      nowPlaying: (guildId) => playback.nowPlaying(guildId),
      upcoming: (guildId) => playback.upcoming(guildId),
    },
  });
  const statuses = new VoiceStatusPresenter({
    channels: (channelId) => discord.statusChannel(channelId),
    logger,
    nowPlaying: (guildId) => playback.nowPlaying(guildId),
  });
  const tracks = new YouTubeTrackResolver(measureYouTubeClient(youtube, metrics));
  const registry = new PlayerRegistry({
    logger,
    observers: [cards, metrics, statuses],
    resolver: tracks,
    suggester: tracks,
    voice: new VoiceConnectionManager({
      channels: (target) => discord.voiceChannel(target),
      ffmpegPath: config.ffmpegPath,
      logger,
      metrics,
      passthrough: config.opusPassthrough,
    }),
  });
  // Annotated to break a type inference cycle with the presenters' closures above.
  const playback: PlaybackService = new PlaybackService(registry, tracks);
  const commands = new CommandRegistry(
    COMMAND_DEFINITIONS,
    createCommandHandlers({
      cards,
      completions: new SearchCompletions({ completer: tracks, logger }),
      definitions: COMMAND_DEFINITIONS,
      health: {
        activePlayers: () => registry.activeCount(),
        heartbeatLatency: () => discord.heartbeatLatency,
        opusPassthrough: config.opusPassthrough,
        startedAt,
        statusChannel: (channelId) => discord.statusChannel(channelId),
        youtubeSignedIn: config.youtubeCookieFile !== undefined,
      },
      playback,
    }),
    {
      definitions: MESSAGE_COMMAND_DEFINITIONS,
      handlers: createMessageCommandHandlers({ cards, links: tracks, playback }),
    },
  );
  const metricsServer = new MetricsServer({
    healthy: () => discord.isConnected,
    logger,
    source: metrics,
  });
  const interactions = new InteractionHandler({
    cards,
    commands,
    logger,
    metrics,
    playback,
  });
  discord.onInteraction((interaction) => interactions.handle(interaction));
  discord.onGuildJoin((joined) => postWelcome(joined, logger));
  discord.onListenersChange((update) => {
    playback.updateListeners(update);
  });

  const shutdown = new GracefulShutdown({
    exit: (code) => process.exit(code),
    finalize: () => flushLogger(logger),
    logger,
    steps: [
      {
        name: 'players',
        run: () => {
          registry.close();
          cards.dispose();
        },
      },
      { name: 'voice channel statuses', run: () => statuses.close() },
      { name: 'discord gateway', run: () => discord.stop() },
      { name: 'metrics server', run: () => metricsServer.close() },
    ],
  });
  shutdown.install(process);
  discord.onGatewayLost(() => {
    void shutdown.run('discord gateway lost', 1);
  });

  try {
    await verifyFfmpeg(config.ffmpegPath);
    prepareAudioResources();
    await metricsServer.listen(METRICS_PORT);
    await discord.start(commands);
  } catch (error) {
    if (shutdown.isRunning) return;
    logger.error({ err: error }, 'startup failed');
    await shutdown.run('startup failed', 1);
  }
}

await main();
