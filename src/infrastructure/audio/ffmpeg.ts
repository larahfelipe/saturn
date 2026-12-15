import { execFile, spawn } from 'node:child_process';
import type { Readable } from 'node:stream';
import { promisify } from 'node:util';

import { AudioStreamError } from '../../application/errors.ts';
import { SaturnError } from '../../shared/errors.ts';

const MIN_BITRATE_KBPS = 8;
const MAX_BITRATE_KBPS = 128;
const STDERR_LIMIT = 4096;

/**
 * One 20 ms Opus packet per Ogg page. FFmpeg's default of one second per page
 * holds back the first audio until a second of it is encoded, and then hands
 * it over in one-second bursts.
 */
const OGG_PAGE_DURATION_US = 20_000;

export type FfmpegArgumentOptions = Pick<OpusEncodeOptions, 'bitrateKbps' | 'copy' | 'startMs'>;

export interface OpusEncodeOptions {
  readonly bitrateKbps: number;
  /** Copies Opus input as it is instead of encoding it again; `bitrateKbps` is then unused. */
  readonly copy?: boolean;
  readonly ffmpegPath: string;
  readonly signal: AbortSignal;
  /**
   * Drops the audio before this input timestamp. Input timestamps are kept,
   * so input that starts partway through the file is cut at the same point.
   */
  readonly startMs?: number;
}

export interface OpusEncoding {
  readonly completion: Promise<void>;
  readonly output: Readable;
}

export class FfmpegUnavailableError extends SaturnError {}

export function encodeOggOpus(input: Readable, options: OpusEncodeOptions): OpusEncoding {
  const { signal } = options;
  const child = spawn(options.ffmpegPath, ffmpegArguments(options), {
    killSignal: 'SIGKILL',
    signal,
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  let inputError: unknown;
  input.on('error', (error) => {
    inputError ??= error;
    child.stdin.destroy();
  });
  child.stdin.on('error', () => undefined);
  input.pipe(child.stdin);

  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk: string) => {
    stderr = (stderr + chunk).slice(-STDERR_LIMIT);
  });

  let spawnError: Error | undefined;
  child.once('error', (error) => {
    if (child.pid === undefined) spawnError = error;
  });
  const exited = new Promise<[number | null, NodeJS.Signals | null]>((resolve) => {
    child.once('close', (code, exitSignal) => {
      input.destroy();
      resolve([code, exitSignal]);
    });
  });

  const completion = exited.then(([code, exitSignal]) => {
    signal.throwIfAborted();
    if (spawnError !== undefined) {
      throw new AudioStreamError('FFmpeg could not be started', { cause: spawnError });
    }
    if (inputError !== undefined) {
      throw new AudioStreamError('Audio source stream failed', { cause: inputError });
    }
    if (code === 0) return;
    const detail = stderr.trim().split('\n').at(-1) ?? '';
    const status = exitSignal === null ? `code ${code}` : `signal ${exitSignal}`;
    throw new AudioStreamError(`FFmpeg exited with ${status}${detail && `: ${detail}`}`);
  });
  completion.catch(() => undefined);

  const release = (): void => {
    input.destroy();
  };
  if (signal.aborted) release();
  else signal.addEventListener('abort', release, { once: true });

  return { completion, output: child.stdout };
}

export function ffmpegArguments(options: FfmpegArgumentOptions): string[] {
  const { bitrateKbps, copy = false, startMs = 0 } = options;
  const seek = startMs > 0;
  return [
    ['-hide_banner', '-loglevel', 'error'],
    seek ? ['-copyts'] : [],
    ['-i', 'pipe:0', '-vn'],
    seek ? ['-ss', (startMs / 1000).toFixed(3)] : [],
    copy
      ? ['-c:a', 'copy']
      : ['-c:a', 'libopus', '-b:a', `${bitrateKbps}k`, '-ar', '48000', '-ac', '2'],
    ['-page_duration', String(OGG_PAGE_DURATION_US), '-f', 'ogg', 'pipe:1'],
  ].flat();
}

export function opusBitrateKbps(channelBitrate: number): number {
  const kbps = Math.floor(channelBitrate / 1000);
  return Math.min(MAX_BITRATE_KBPS, Math.max(MIN_BITRATE_KBPS, kbps));
}

export async function verifyFfmpeg(ffmpegPath: string): Promise<void> {
  let encoders: string;
  try {
    ({ stdout: encoders } = await promisify(execFile)(ffmpegPath, ['-hide_banner', '-encoders'], {
      timeout: 10_000,
    }));
  } catch (error) {
    throw new FfmpegUnavailableError(`FFmpeg is not available at "${ffmpegPath}"`, {
      cause: error,
    });
  }
  if (!/^\s*A\S*\s+libopus\s/m.test(encoders)) {
    throw new FfmpegUnavailableError('FFmpeg was built without the libopus encoder');
  }
}
