import type { AudioSource } from './TrackResolver.ts';

export interface AudioSession {
  readonly channelId: string | undefined;
  destroy(): void;
  /** The position in the current track, counting from where `play` started it. */
  readonly elapsedMs: number;
  pause(): boolean;
  /** Plays `source` to its end, from `startMs` when given. */
  play(source: AudioSource, signal: AbortSignal, startMs?: number): Promise<void>;
  /**
   * Opens `source` ahead of its `play`, so that it starts without waiting for
   * the stream. Holds one source: preloading another, or playing any other,
   * releases it. `signal` releases it unless `play` has taken it over.
   */
  preload(source: AudioSource, signal: AbortSignal): void;
  resume(): boolean;
}

export interface ConnectOptions {
  readonly onLost: (error: Error) => void;
  readonly signal: AbortSignal;
}

export interface VoiceConnector {
  connect(target: VoiceTarget, options: ConnectOptions): Promise<AudioSession>;
}

export interface VoiceTarget {
  readonly channelId: string;
  readonly guildId: string;
}
