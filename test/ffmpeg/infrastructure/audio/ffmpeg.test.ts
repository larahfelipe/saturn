import { execFile } from 'node:child_process';
import { PassThrough, Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { promisify } from 'node:util';

import { createAudioResource, StreamType } from '@discordjs/voice';
import { describe, expect, it } from 'vitest';

import { AudioStreamError } from '../../../../src/application/errors.ts';
import { encodeOggOpus, verifyFfmpeg } from '../../../../src/infrastructure/audio/ffmpeg.ts';
import type { OpusEncodeOptions } from '../../../../src/infrastructure/audio/ffmpeg.ts';

const FFMPEG_PATH = process.env.FFMPEG_PATH ?? 'ffmpeg';

const CLUSTER_ID = Buffer.from([0x1f, 0x43, 0xb6, 0x75]);

function encode(
  input: Readable,
  options: Partial<Pick<OpusEncodeOptions, 'copy' | 'signal' | 'startMs'>> = {},
) {
  return encodeOggOpus(input, {
    bitrateKbps: 64,
    ffmpegPath: FFMPEG_PATH,
    signal: new AbortController().signal,
    ...options,
  });
}

async function ffmpeg(args: readonly string[], input: Buffer): Promise<Buffer> {
  const run = promisify(execFile)(FFMPEG_PATH, ['-loglevel', 'error', ...args], {
    encoding: 'buffer',
    maxBuffer: 16 * 1024 * 1024,
  });
  run.child.stdin?.end(input);
  const { stdout } = await run;
  return stdout;
}

async function packetsOf(ogg: Readable): Promise<number> {
  const resource = createAudioResource(ogg, { inputType: StreamType.OggOpus });
  const packets = await resource.playStream.toArray();
  return packets.length;
}

function toneWav(seconds: number, sampleRate: number, channels: number): Buffer {
  const frames = seconds * sampleRate;
  const data = Buffer.alloc(frames * channels * 2);
  for (let frame = 0; frame < frames; frame++) {
    const sample = Math.round(Math.sin((2 * Math.PI * 440 * frame) / sampleRate) * 0.3 * 0x7f_ff);
    for (let channel = 0; channel < channels; channel++) {
      data.writeInt16LE(sample, (frame * channels + channel) * 2);
    }
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * channels * 2, 28);
  header.writeUInt16LE(channels * 2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

/**
 * WebM Opus in one-second clusters. From `cluster` on, it is what YouTube
 * streams from a position: the file's header, then the cluster holding the
 * position and the ones after it, with the file's timestamps.
 */
async function webmOpus(wav: Buffer, cluster = 0): Promise<Buffer> {
  const args = ['-i', 'pipe:0', '-c:a', 'libopus', '-cluster_time_limit', '1000'];
  const webm = await ffmpeg([...args, '-f', 'webm', 'pipe:1'], wav);
  const clusters: number[] = [];
  for (let at = webm.indexOf(CLUSTER_ID); at !== -1; at = webm.indexOf(CLUSTER_ID, at + 4)) {
    clusters.push(at);
  }
  const [first = 0] = clusters;
  return Buffer.concat([webm.subarray(0, first), webm.subarray(clusters[cluster] ?? first)]);
}

describe('FFmpeg', () => {
  it('has the libopus encoder', async () => {
    await expect(verifyFfmpeg(FFMPEG_PATH)).resolves.toBeUndefined();
  });

  it('encodes audio to 48 kHz stereo Ogg/Opus', async () => {
    const { completion, output } = encode(Readable.from([toneWav(2, 44_100, 1)]));

    const ogg = await buffer(output);
    await expect(completion).resolves.toBeUndefined();

    expect(ogg.subarray(0, 4).toString('latin1')).toBe('OggS');
    const head = ogg.indexOf('OpusHead');
    expect(head).toBeGreaterThan(0);
    expect(ogg.readUInt8(head + 9)).toBe(2);
    expect(ogg.readUInt32LE(head + 12)).toBe(48_000);
  });

  it('produces 20 ms Opus packets that @discordjs/voice can demux', async () => {
    const { completion, output } = encode(Readable.from([toneWav(2, 48_000, 2)]));
    const resource = createAudioResource(output, { inputType: StreamType.OggOpus });

    const packets: Buffer[] = [];
    for await (const packet of resource.playStream) packets.push(packet as Buffer);
    await expect(completion).resolves.toBeUndefined();

    expect(packets.length).toBeGreaterThanOrEqual(95);
    expect(packets.length).toBeLessThanOrEqual(110);
  });

  it('writes each packet in its own Ogg page', async () => {
    const { completion, output } = encode(Readable.from([toneWav(2, 48_000, 2)]));

    const ogg = await buffer(output);
    await expect(completion).resolves.toBeUndefined();

    let pages = 0;
    for (let at = ogg.indexOf('OggS'); at !== -1; at = ogg.indexOf('OggS', at + 4)) pages++;
    expect(pages).toBeGreaterThanOrEqual(95);
  });

  it('delivers audio before the input has a full second of it', async () => {
    const encoded = encode(Readable.from([toneWav(4, 48_000, 2)]));
    const ogg = await buffer(encoded.output);
    await encoded.completion;
    const input = new PassThrough();
    input.write(ogg.subarray(0, 4000));
    const controller = new AbortController();
    const { output } = encode(input, { signal: controller.signal });
    const resource = createAudioResource(output, { inputType: StreamType.OggOpus });

    try {
      await new Promise((resolve) => resource.playStream.once('readable', resolve));
      expect(resource.playStream.read()).toBeInstanceOf(Buffer);
    } finally {
      controller.abort();
    }
  });

  it('copies WebM Opus into 20 ms packets without encoding it again', async () => {
    const webm = await webmOpus(toneWav(2, 48_000, 2));
    const { completion, output } = encode(Readable.from([webm]), { copy: true });

    const packets = await packetsOf(output);
    await expect(completion).resolves.toBeUndefined();

    expect(packets).toBeGreaterThanOrEqual(95);
    expect(packets).toBeLessThanOrEqual(110);
  });

  it.each([
    ['copied', true],
    ['encoded', false],
  ])('cuts %s input that starts partway through at the start position', async (_, copy) => {
    const whole = await webmOpus(toneWav(4, 48_000, 2));
    const webm = await webmOpus(toneWav(4, 48_000, 2), 2);
    expect(webm.length).toBeLessThan(whole.length);
    const { completion, output } = encode(Readable.from([webm]), {
      copy,
      startMs: 2500,
    });

    const packets = await packetsOf(output);
    await expect(completion).resolves.toBeUndefined();

    expect(packets).toBeGreaterThanOrEqual(70);
    expect(packets).toBeLessThanOrEqual(80);
  });

  it('cuts input that starts at the beginning at the start position', async () => {
    const webm = await webmOpus(toneWav(4, 48_000, 2));
    const { completion, output } = encode(Readable.from([webm]), {
      copy: true,
      startMs: 2500,
    });

    const packets = await packetsOf(output);
    await expect(completion).resolves.toBeUndefined();

    expect(packets).toBeGreaterThanOrEqual(70);
    expect(packets).toBeLessThanOrEqual(80);
  });

  it('reports undecodable input', async () => {
    const { completion, output } = encode(Readable.from([Buffer.alloc(64 * 1024, 0x5a)]));
    output.resume();

    await expect(completion).rejects.toThrow(AudioStreamError);
    await expect(completion).rejects.toThrow(/^FFmpeg exited with code \d+: /);
  });

  it('is killed when playback is cancelled', async () => {
    const input = new PassThrough();
    input.write(toneWav(10, 48_000, 2));
    const controller = new AbortController();
    const { completion, output } = encode(input, { signal: controller.signal });
    output.resume();
    await new Promise((resolve) => output.once('data', resolve));

    const reason = new Error('skipped');
    controller.abort(reason);

    await expect(completion).rejects.toBe(reason);
    expect(input.destroyed).toBe(true);
  });
});
