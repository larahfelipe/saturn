import type { Track } from '../../domain/music/Track.ts';
import type { AudioSession } from '../ports/Voice.ts';
import type { AudioSourceLoader } from './AudioSourceLoader.ts';
import type { QueueEntry } from './QueueEntry.ts';

export interface PreloaderOptions {
  readonly leadMs: number;
  readonly loader: AudioSourceLoader;
  /** Called once the window for preloading opens. */
  readonly onDue: () => void;
}

export class Preloader {
  /** Whether the current track is within the lead time of its end. */
  get isDue(): boolean {
    return this.#due;
  }

  #due = false;
  readonly #leadMs: number;
  readonly #loader: AudioSourceLoader;
  readonly #onDue: () => void;
  #preload: { readonly controller: AbortController; readonly entry: QueueEntry } | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(options: PreloaderOptions) {
    this.#leadMs = options.leadMs;
    this.#loader = options.loader;
    this.#onDue = options.onDue;
  }

  closeWindow(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#due = false;
  }

  /** Preloads `next` in place of whatever was preloaded before. */
  prepare(session: AudioSession, next: QueueEntry | undefined, epoch: AbortSignal): void {
    if (next === this.#preload?.entry) return;
    this.release();
    if (next === undefined) return;
    const preload = { controller: new AbortController(), entry: next };
    this.#preload = preload;
    const signal = AbortSignal.any([epoch, preload.controller.signal]);
    if (next.source !== undefined) {
      session.preload(next.source, signal);
      return;
    }
    const lookup = this.#loader.load(next, epoch);
    lookup.then(
      (source) => {
        if (this.#preload === preload && !signal.aborted) session.preload(source, signal);
      },
      () => {
        this.#loader.forget(next, lookup);
      },
    );
  }

  /** Releases the preloaded track, unless it is `starting`, which the session takes over. */
  release(starting?: QueueEntry): void {
    if (this.#preload?.entry !== starting) this.#preload?.controller.abort();
    this.#preload = undefined;
  }

  /** Opens the window for preloading once `track` is within the lead time of its end. */
  watch(session: AudioSession, track: Track): void {
    if (track.durationMs <= 0) return;
    const check = (): void => {
      const untilDueMs = track.durationMs - session.elapsedMs - this.#leadMs;
      if (untilDueMs > 0) {
        this.#timer = setTimeout(check, untilDueMs);
        return;
      }
      this.#timer = undefined;
      this.#due = true;
      this.#onDue();
    };
    check();
  }
}
