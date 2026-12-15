import { inspect } from 'node:util';

import { describe, expect, it } from 'vitest';

import { ConfigurationError, loadConfig } from '../../../src/config/environment.ts';

const TOKEN = 'MTA0.test-token.value';

describe(loadConfig, () => {
  it('applies defaults for optional settings', () => {
    const config = loadConfig({ BOT_TOKEN: TOKEN });

    expect(config.botToken).toBe(TOKEN);
    expect(config).toEqual({
      activityStatus: undefined,
      environment: 'production',
      ffmpegPath: 'ffmpeg',
      opusPassthrough: true,
      youtubeCookieFile: undefined,
    });
  });

  it('reads every supported variable', () => {
    const config = loadConfig({
      APP_ENVIRONMENT: 'development',
      BOT_ACTIVITY_STATUS: ' Hello, earth! ',
      BOT_TOKEN: ` ${TOKEN}\n`,
      FFMPEG_PATH: '/usr/bin/ffmpeg',
      OPUS_PASSTHROUGH: ' false ',
      YOUTUBE_COOKIE_FILE: ' /run/secrets/youtube-cookies.txt ',
    });

    expect(config.botToken).toBe(TOKEN);
    expect(config).toEqual({
      activityStatus: 'Hello, earth!',
      environment: 'development',
      ffmpegPath: '/usr/bin/ffmpeg',
      opusPassthrough: false,
      youtubeCookieFile: '/run/secrets/youtube-cookies.txt',
    });
  });

  it('treats blank optional values as unset', () => {
    const config = loadConfig({
      APP_ENVIRONMENT: '',
      BOT_ACTIVITY_STATUS: '  ',
      BOT_TOKEN: TOKEN,
      FFMPEG_PATH: ' ',
      OPUS_PASSTHROUGH: '',
      YOUTUBE_COOKIE_FILE: '',
    });

    expect(config).toEqual({
      activityStatus: undefined,
      environment: 'production',
      ffmpegPath: 'ffmpeg',
      opusPassthrough: true,
      youtubeCookieFile: undefined,
    });
  });

  it.each([undefined, '', ' '.repeat(3)])('requires BOT_TOKEN (%j)', (token) => {
    expect(() => loadConfig({ BOT_TOKEN: token })).toThrow(
      new ConfigurationError('Invalid configuration: BOT_TOKEN is required'),
    );
  });

  it.each(['staging', 'Production', 'dev'])('rejects APP_ENVIRONMENT=%s', (environment) => {
    expect(() => loadConfig({ APP_ENVIRONMENT: environment, BOT_TOKEN: TOKEN })).toThrow(
      'APP_ENVIRONMENT must be one of: development, production',
    );
  });

  it.each(['yes', '1', 'False'])('rejects OPUS_PASSTHROUGH=%s', (passthrough) => {
    expect(() => loadConfig({ BOT_TOKEN: TOKEN, OPUS_PASSTHROUGH: passthrough })).toThrow(
      new ConfigurationError('Invalid configuration: OPUS_PASSTHROUGH must be true or false'),
    );
  });

  it('reports every problem at once without echoing values', () => {
    let error: unknown;
    try {
      loadConfig({ APP_ENVIRONMENT: 'secret-looking-value' });
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(ConfigurationError);
    expect((error as Error).message).toBe(
      'Invalid configuration: BOT_TOKEN is required; APP_ENVIRONMENT must be one of: development, production',
    );
  });

  it('never reveals the token when serialized or inspected', () => {
    const config = loadConfig({ BOT_TOKEN: TOKEN });

    expect(JSON.stringify(config)).not.toContain(TOKEN);
    expect(inspect(config)).not.toContain(TOKEN);
    expect({ ...config }).not.toHaveProperty('botToken');
  });

  it('returns an immutable config', () => {
    const config = loadConfig({ BOT_TOKEN: TOKEN });

    expect(Object.isFrozen(config)).toBe(true);
  });
});
