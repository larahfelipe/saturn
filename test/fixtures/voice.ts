import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import type { Readable } from 'node:stream';

import { VoiceConnectionDisconnectReason, VoiceConnectionStatus } from '@discordjs/voice';
import type { AudioPlayer, VoiceConnection } from '@discordjs/voice';

import type { AudioSource } from '../../src/application/ports/TrackResolver.ts';
import type { VoiceMetrics } from '../../src/infrastructure/audio/VoiceMetrics.ts';

export interface FakeDisconnect {
  readonly closeCode?: number;
  readonly reason?: VoiceConnectionDisconnectReason;
}

export interface FakeSubscription {
  readonly player: AudioPlayer;
  unsubscribe(): void;
  unsubscribed: boolean;
}

export class FakeVoiceConnection extends EventEmitter {
  destroyCount = 0;
  failingRejoins = 0;
  readonly joinConfig: { channelId: string | null } = { channelId: 'voice-1' };
  readonly rejoins: number[] = [];
  state: FakeDisconnect & { status: VoiceConnectionStatus } = {
    status: VoiceConnectionStatus.Signalling,
  };
  readonly subscriptions: FakeSubscription[] = [];

  asConnection(): VoiceConnection {
    return this as unknown as VoiceConnection;
  }

  destroy(): void {
    if (this.state.status === VoiceConnectionStatus.Destroyed) {
      throw new Error('Cannot destroy VoiceConnection - it has already been destroyed');
    }
    this.destroyCount++;
    this.setStatus(VoiceConnectionStatus.Destroyed);
  }

  rejoin(): boolean {
    if (this.state.status === VoiceConnectionStatus.Destroyed) return false;
    this.rejoins.push(performance.now());
    if (this.rejoins.length > this.failingRejoins) {
      this.setStatus(VoiceConnectionStatus.Signalling);
      return true;
    }
    this.setStatus(VoiceConnectionStatus.Disconnected, {
      reason: VoiceConnectionDisconnectReason.AdapterUnavailable,
    });
    return false;
  }

  setStatus(status: VoiceConnectionStatus, disconnect: FakeDisconnect = {}): void {
    const previous = this.state;
    this.state = { status, ...disconnect };
    this.emit('stateChange', previous, this.state);
    this.emit(status, previous, this.state);
  }

  subscribe(player: AudioPlayer): FakeSubscription | undefined {
    if (this.state.status === VoiceConnectionStatus.Destroyed) return undefined;
    const subscription: FakeSubscription = {
      player,
      unsubscribe() {
        this.unsubscribed = true;
      },
      unsubscribed: false,
    };
    this.subscriptions.push(subscription);
    return subscription;
  }
}

export class RecordingVoiceMetrics implements VoiceMetrics {
  readonly audioStarts: { ms: number; preloaded: boolean }[] = [];
  readonly joins: { ms: number; ready: boolean }[] = [];
  rejoins = 0;

  audioStarted(ms: number, preloaded: boolean): void {
    this.audioStarts.push({ ms, preloaded });
  }

  voiceJoined(ready: boolean, ms: number): void {
    this.joins.push({ ms, ready });
  }

  voiceRejoining(): void {
    this.rejoins++;
  }
}

export class StreamSource implements AudioSource {
  readonly opus: boolean;
  readonly signals: AbortSignal[] = [];
  readonly starts: (number | undefined)[] = [];
  readonly streams: PassThrough[] = [];

  get stream(): PassThrough | undefined {
    return this.streams.at(-1);
  }

  readonly #data: Buffer;
  readonly #end: boolean;

  constructor(data: Buffer, { end = true, opus = false }: { end?: boolean; opus?: boolean } = {}) {
    this.#data = data;
    this.#end = end;
    this.opus = opus;
  }

  open(signal: AbortSignal, startMs?: number): Readable {
    this.starts.push(startMs);
    const stream = new PassThrough();
    if (this.#end) stream.end(this.#data);
    else stream.write(this.#data);
    this.streams.push(stream);
    this.signals.push(signal);
    return stream;
  }
}
