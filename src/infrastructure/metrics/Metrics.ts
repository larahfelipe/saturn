import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from '@prometheus-io/client';

import type { TrackFailure } from '../../application/errors.ts';
import type {
  PlaybackEndReason,
  PlaybackObserver,
} from '../../application/ports/PlaybackObserver.ts';
import type { Track } from '../../domain/music/Track.ts';
import type { VoiceMetrics } from '../audio/VoiceMetrics.ts';
import type { CommandMetrics } from '../discord/interactions/CommandMetrics.ts';
import type { YouTubeMetrics, YouTubeOperation } from '../youtube/measureYouTubeClient.ts';

/** The gateway connection, read at scrape time. */
export interface GatewayStats {
  readonly guildCount: number;
  /** The last heartbeat round trip in milliseconds, or -1 before the first. */
  readonly heartbeatLatency: number;
}

export interface MetricsOptions {
  readonly activePlayers: () => number;
  readonly commands: readonly string[];
  readonly gateway?: GatewayStats;
}

const SECONDS_BUCKETS = [0.1, 0.25, 0.5, 1, 2.5, 5, 10, 20];

export class Metrics implements CommandMetrics, PlaybackObserver, VoiceMetrics, YouTubeMetrics {
  get contentType(): string {
    return this.#registry.contentType;
  }

  readonly #audioStarts: Histogram<'preloaded'>;
  readonly #commands: Counter<'command'>;
  readonly #gatewayReconnects: Counter;
  readonly #registry = new Registry();
  readonly #sessionsEnded: Counter<'reason'>;
  readonly #trackFailures: Counter<'failure'>;
  readonly #tracksStarted: Counter;
  readonly #voiceJoinDurations: Histogram;
  readonly #voiceJoins: Counter<'outcome'>;
  readonly #voiceRejoins: Counter;
  readonly #youtubeDurations: Histogram<'operation'>;
  readonly #youtubeRequests: Counter<'operation' | 'outcome'>;

  constructor(options: MetricsOptions) {
    const registers = [this.#registry];
    collectDefaultMetrics({ register: this.#registry });
    this.#commands = new Counter({
      help: 'The total number of commands processed by the bot',
      labelNames: ['command'],
      name: 'saturn_commands_processed_total',
      registers,
    });
    for (const command of options.commands) this.#commands.inc({ command }, 0);

    const { activePlayers } = options;
    new Gauge({
      collect() {
        this.set(Math.max(0, activePlayers()));
      },
      help: 'The number of active guild players running',
      name: 'saturn_active_players',
      registers,
    });

    this.#tracksStarted = new Counter({
      help: 'Tracks that started playing',
      name: 'saturn_tracks_started_total',
      registers,
    });
    this.#trackFailures = new Counter({
      help: 'Tracks skipped because they could not be played, by why',
      labelNames: ['failure'],
      name: 'saturn_track_failures_total',
      registers,
    });
    this.#sessionsEnded = new Counter({
      help: 'Playback sessions that ended, by why',
      labelNames: ['reason'],
      name: 'saturn_playback_sessions_ended_total',
      registers,
    });

    this.#youtubeRequests = new Counter({
      help: 'Requests to YouTube, by operation and outcome',
      labelNames: ['operation', 'outcome'],
      name: 'saturn_youtube_requests_total',
      registers,
    });
    this.#youtubeDurations = new Histogram({
      buckets: SECONDS_BUCKETS,
      help: 'How long requests to YouTube took, whatever their outcome',
      labelNames: ['operation'],
      name: 'saturn_youtube_request_duration_seconds',
      registers,
    });

    this.#voiceJoins = new Counter({
      help: 'Voice channel joins, by outcome',
      labelNames: ['outcome'],
      name: 'saturn_voice_joins_total',
      registers,
    });
    this.#voiceJoinDurations = new Histogram({
      buckets: SECONDS_BUCKETS,
      help: 'How long joining a voice channel took, for joins that became ready',
      name: 'saturn_voice_join_duration_seconds',
      registers,
    });
    this.#voiceRejoins = new Counter({
      help: 'Times a dropped voice connection was joined again',
      name: 'saturn_voice_rejoins_total',
      registers,
    });
    this.#audioStarts = new Histogram({
      buckets: SECONDS_BUCKETS,
      help: 'How long a track took from being asked to play to its first audio',
      labelNames: ['preloaded'],
      name: 'saturn_audio_start_duration_seconds',
      registers,
    });

    this.#gatewayReconnects = new Counter({
      help: 'Times the Discord gateway connection was reconnected',
      name: 'saturn_discord_gateway_reconnects_total',
      registers,
    });
    const { gateway } = options;
    if (gateway === undefined) return;
    new Gauge({
      collect() {
        this.set(gateway.guildCount);
      },
      help: 'The number of guilds the bot is in',
      name: 'saturn_discord_guilds',
      registers,
    });
    new Gauge({
      collect() {
        const ms = gateway.heartbeatLatency;
        this.set(ms < 0 ? NaN : ms / 1000);
      },
      help: 'The last Discord gateway heartbeat round trip, NaN before the first',
      name: 'saturn_discord_gateway_latency_seconds',
      registers,
    });
  }

  audioStarted(ms: number, preloaded: boolean): void {
    this.#audioStarts.observe({ preloaded: String(preloaded) }, ms / 1000);
  }

  gatewayReconnecting(): void {
    this.#gatewayReconnects.inc();
  }

  playbackChanged(): void {
    // Nothing to count.
  }

  playbackEnded(_guildId: string, reason: PlaybackEndReason): void {
    this.#sessionsEnded.inc({ reason });
  }

  recordCommand(name: string): void {
    this.#commands.inc({ command: name });
  }

  render(): Promise<string> {
    return this.#registry.metrics();
  }

  trackFailed(_guildId: string, _track: Track, failure: TrackFailure): void {
    this.#trackFailures.inc({ failure });
  }

  trackStarted(): void {
    this.#tracksStarted.inc();
  }

  voiceJoined(ready: boolean, ms: number): void {
    this.#voiceJoins.inc({ outcome: ready ? 'ready' : 'failed' });
    if (ready) this.#voiceJoinDurations.observe(ms / 1000);
  }

  voiceRejoining(): void {
    this.#voiceRejoins.inc();
  }

  youtubeRequest(operation: YouTubeOperation, outcome: string, ms: number): void {
    this.#youtubeRequests.inc({ operation, outcome });
    this.#youtubeDurations.observe({ operation }, ms / 1000);
  }
}
