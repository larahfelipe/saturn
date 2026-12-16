/** What the voice layer reports for metrics. */
export interface VoiceMetrics {
  /** A track's first audio played `ms` after it was asked to play. */
  audioStarted(ms: number, preloaded: boolean): void;
  /** Joining a voice channel ended `ms` after it began, ready or failed; cancelled joins are not reported. */
  voiceJoined(ready: boolean, ms: number): void;
  /** A dropped voice connection is being joined again. */
  voiceRejoining(): void;
}
