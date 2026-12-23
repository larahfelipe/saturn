import type { NowPlaying } from '../../application/music/GuildPlayer.ts';
import type { Logger } from '../../application/ports/Logger.ts';
import type { PlaybackObserver } from '../../application/ports/PlaybackObserver.ts';

export interface StatusChannel {
  readonly canShowStatus: boolean;
  setStatus(status: string | null): Promise<void>;
}

export interface VoiceStatusPresenterOptions {
  readonly channels: (channelId: string) => StatusChannel | undefined;
  readonly logger: Logger;
  readonly nowPlaying: (guildId: string) => NowPlaying | undefined;
  readonly updateDelayMs?: number;
}

export const STATUS_UPDATE_DELAY_MS = 1000;

interface ChannelStatus {
  readonly channelId: string;
  readonly text: string;
}

interface GuildStatus {
  desired: ChannelStatus | undefined;
  shown: ChannelStatus | undefined;
  timer: ReturnType<typeof setTimeout> | undefined;
  writing: Promise<void> | undefined;
}

type StatusWrite = ChannelStatus | { readonly channelId: string; readonly text: null };

/**
 * Shows the current track as the status of Saturn's voice channel, and clears
 * it when playback ends or moves to another channel. Bursts of changes become
 * one update, with at most one request to Discord in flight per guild.
 */
export class VoiceStatusPresenter implements PlaybackObserver {
  readonly #channels: (channelId: string) => StatusChannel | undefined;
  readonly #logger: Logger;
  readonly #nowPlaying: (guildId: string) => NowPlaying | undefined;
  readonly #statuses = new Map<string, GuildStatus>();
  readonly #unpermittedChannels = new Set<string>();
  readonly #updateDelayMs: number;

  constructor(options: VoiceStatusPresenterOptions) {
    this.#channels = options.channels;
    this.#logger = options.logger;
    this.#nowPlaying = options.nowPlaying;
    this.#updateDelayMs = options.updateDelayMs ?? STATUS_UPDATE_DELAY_MS;
  }

  /** Clears every status Saturn shows, without waiting for the update delay. */
  async close(): Promise<void> {
    await Promise.all(
      [...this.#statuses].map(([guildId, status]) => {
        clearTimeout(status.timer);
        status.timer = undefined;
        status.desired = undefined;
        return this.#flush(guildId, status);
      }),
    );
  }

  playbackChanged(guildId: string): void {
    this.#refresh(guildId);
  }

  playbackEnded(guildId: string): void {
    this.#show(guildId, undefined);
  }

  trackFailed(): void {
    // The next track's start, or the end of playback, updates the status.
  }

  trackStarted(guildId: string): void {
    this.#refresh(guildId);
  }

  #flush(guildId: string, status: GuildStatus): Promise<void> {
    status.writing ??= this.#writeAll(guildId, status).finally(() => {
      status.writing = undefined;
      this.#schedule(guildId, status);
    });
    return status.writing;
  }

  #refresh(guildId: string): void {
    const current = this.#nowPlaying(guildId);
    const channelId = current?.channelId;
    this.#show(
      guildId,
      current === undefined || channelId === undefined
        ? undefined
        : { channelId, text: statusText(current) },
    );
  }

  #schedule(guildId: string, status: GuildStatus): void {
    if (status.timer !== undefined) return;
    if (nextWrite(status) === undefined) {
      if (status.shown === undefined) this.#statuses.delete(guildId);
      return;
    }
    status.timer = setTimeout(() => {
      status.timer = undefined;
      void this.#flush(guildId, status);
    }, this.#updateDelayMs);
  }

  #show(guildId: string, desired: ChannelStatus | undefined): void {
    const status = this.#statuses.get(guildId) ?? {
      desired: undefined,
      shown: undefined,
      timer: undefined,
      writing: undefined,
    };
    if (!sameStatus(status.desired, desired)) status.desired = desired;
    this.#statuses.set(guildId, status);
    if (status.writing === undefined) this.#schedule(guildId, status);
  }

  async #write(guildId: string, { channelId, text }: StatusWrite): Promise<boolean> {
    const channel = this.#channels(channelId);
    if (channel === undefined) return false;
    if (!channel.canShowStatus) {
      if (!this.#unpermittedChannels.has(channelId)) {
        this.#unpermittedChannels.add(channelId);
        this.#logger.info({ channelId, guildId }, 'voice channel status not permitted');
      }
      return false;
    }
    try {
      await channel.setStatus(text);
      return true;
    } catch (error) {
      this.#logger.warn({ channelId, err: error, guildId }, 'voice channel status update failed');
      return false;
    }
  }

  async #writeAll(guildId: string, status: GuildStatus): Promise<void> {
    for (let write = nextWrite(status); write !== undefined; write = nextWrite(status)) {
      const written = await this.#write(guildId, write);
      if (write.text === null) status.shown = undefined;
      else if (written) status.shown = write;
      else if (status.desired === write) status.desired = undefined;
    }
  }
}

export function statusText({ paused, track }: NowPlaying): string {
  return `${paused ? '⏸️' : '🎶'} ${track.title}`;
}

function nextWrite({ desired, shown }: GuildStatus): StatusWrite | undefined {
  if (shown !== undefined && shown.channelId !== desired?.channelId) {
    return { channelId: shown.channelId, text: null };
  }
  if (desired !== undefined && desired.text !== shown?.text) return desired;
  return undefined;
}

function sameStatus(a: ChannelStatus | undefined, b: ChannelStatus | undefined): boolean {
  return a?.channelId === b?.channelId && a?.text === b?.text;
}
