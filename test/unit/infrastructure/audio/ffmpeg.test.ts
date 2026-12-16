import { describe, expect, it } from 'vitest';

import { ffmpegArguments, opusBitrateKbps } from '../../../../src/infrastructure/audio/ffmpeg.ts';

describe(opusBitrateKbps, () => {
  it.each([
    [64_000, 64],
    [96_500, 96],
    [128_000, 128],
    [384_000, 128],
    [8000, 8],
    [0, 8],
  ])('maps a %i bit/s channel to %i kbit/s', (channelBitrate, expected) => {
    expect(opusBitrateKbps(channelBitrate)).toBe(expected);
  });
});

describe(ffmpegArguments, () => {
  it('encodes stdin to 48 kHz stereo Ogg/Opus on stdout at the given bitrate, a packet per page', () => {
    expect(ffmpegArguments({ bitrateKbps: 96 })).toEqual([
      '-hide_banner',
      '-loglevel',
      'error',
      '-i',
      'pipe:0',
      '-vn',
      '-c:a',
      'libopus',
      '-b:a',
      '96k',
      '-ar',
      '48000',
      '-ac',
      '2',
      '-page_duration',
      '20000',
      '-f',
      'ogg',
      'pipe:1',
    ]);
  });

  it('copies Opus input into Ogg pages without encoding it again', () => {
    expect(ffmpegArguments({ bitrateKbps: 96, copy: true }).join(' ')).toBe(
      '-hide_banner -loglevel error -i pipe:0 -vn -c:a copy -page_duration 20000 -f ogg pipe:1',
    );
  });

  it('drops the audio before the start position, measured in input timestamps', () => {
    expect(ffmpegArguments({ bitrateKbps: 64, copy: true, startMs: 83_250 }).join(' ')).toBe(
      '-hide_banner -loglevel error -copyts -i pipe:0 -vn -ss 83.250 -c:a copy -page_duration 20000 -f ogg pipe:1',
    );
  });

  it('starts at the beginning without seek arguments', () => {
    expect(ffmpegArguments({ bitrateKbps: 64, startMs: 0 })).toEqual(
      ffmpegArguments({ bitrateKbps: 64 }),
    );
  });
});
