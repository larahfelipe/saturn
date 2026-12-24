import { HISTORY_LENGTH } from './limits.ts';
import type { QueueEntry } from './QueueEntry.ts';

export class PlayHistory {
  get isEmpty(): boolean {
    return this.#entries.length === 0;
  }

  get last(): QueueEntry | undefined {
    return this.#entries.at(-1);
  }

  #entries: readonly QueueEntry[] = [];

  add(entry: QueueEntry): void {
    this.#entries = [...this.#entries, entry].slice(-HISTORY_LENGTH);
  }

  clear(): void {
    this.#entries = [];
  }

  forget(entry: QueueEntry): void {
    this.#entries = this.#entries.filter((played) => played !== entry);
  }

  snapshot(): readonly QueueEntry[] {
    return this.#entries;
  }

  takeLast(): QueueEntry | undefined {
    const { last } = this;
    this.#entries = this.#entries.slice(0, -1);
    return last;
  }
}
