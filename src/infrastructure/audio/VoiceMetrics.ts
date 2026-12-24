export interface VoiceMetrics {
  /** A track's first audio played `ms` after it was asked to play. */
  audioStarted(ms: number, preloaded: boolean): void;
  /** Joining a voice channel ended `ms` after it began, ready or failed; cancelled joins are not reported. */
  voiceJoined(ready: boolean, ms: number): void;
  voiceRejoining(): void;
}
