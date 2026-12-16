import { DiscordAPIError, HTTPError, RateLimitError } from 'discord.js';
import { describe, expect, it } from 'vitest';

import { VoiceConnectionError } from '../../../../src/application/errors.ts';
import { createLogger, flushLogger } from '../../../../src/infrastructure/logging/logger.ts';

class MemoryDestination {
  flushCount = 0;
  readonly lines: Record<string, unknown>[] = [];

  flush(callback: () => void): void {
    this.flushCount++;
    callback();
  }

  write(line: string): void {
    this.lines.push(JSON.parse(line) as Record<string, unknown>);
  }
}

const TOKEN = 'aW50ZXJhY3Rpb246MTIzNDU2Nzg5MDEyMzQ1Njc4OTpzZWNyZXQ';
const WEBHOOK_URL = `https://discord.com/api/v10/webhooks/111111111111111111/${TOKEN}/messages/@original`;
const CALLBACK_URL = `https://discord.com/api/v10/interactions/222222222222222222/${TOKEN}/callback?with_response=true`;

function apiError(url: string): DiscordAPIError {
  return new DiscordAPIError(
    { code: 10_062, message: 'Unknown interaction' },
    10_062,
    404,
    'POST',
    url,
    { body: { content: 'Queued a song for <@333333333333333333>' }, files: undefined },
  );
}

function logged(error: unknown): Record<string, unknown> {
  const destination = new MemoryDestination();
  createLogger('production', destination).error({ err: error }, 'request failed');
  return destination.lines[0]?.err as Record<string, unknown>;
}

describe(createLogger, () => {
  it('logs info and above as JSON in production', () => {
    const destination = new MemoryDestination();
    const logger = createLogger('production', destination);

    logger.debug({}, 'hidden');
    logger.info({ guildId: '1' }, 'visible');

    expect(destination.lines).toEqual([
      expect.objectContaining({ guildId: '1', level: 30, msg: 'visible' }),
    ]);
  });

  it('includes debug logs in development', () => {
    const destination = new MemoryDestination();
    const logger = createLogger('development', destination);

    logger.debug({}, 'details');

    expect(destination.lines).toEqual([expect.objectContaining({ level: 20, msg: 'details' })]);
  });

  it('redacts credentials at the top level and one object deep', () => {
    const destination = new MemoryDestination();
    const logger = createLogger('production', destination);

    logger.info(
      {
        authorization: 'c',
        botToken: 'b',
        config: { botToken: 'd', environment: 'production' },
        cookie: 'f',
        headers: { authorization: 'e', cookie: 'g' },
        token: 'a',
      },
      'secrets',
    );

    expect(destination.lines[0]).toMatchObject({
      authorization: '[Redacted]',
      botToken: '[Redacted]',
      config: { botToken: '[Redacted]', environment: 'production' },
      cookie: '[Redacted]',
      headers: { authorization: '[Redacted]', cookie: '[Redacted]' },
      token: '[Redacted]',
    });
    expect(JSON.stringify(destination.lines)).not.toMatch(/"[a-g]"/);
  });

  it('serializes errors with their causes', () => {
    const destination = new MemoryDestination();
    const logger = createLogger('production', destination);
    const error = new VoiceConnectionError('Voice connection lost', {
      cause: new Error('socket closed'),
    });

    logger.child({ guildId: '1' }).error({ err: error }, 'playback halted');

    expect(destination.lines[0]).toMatchObject({
      err: {
        message: 'Voice connection lost: socket closed',
        type: 'VoiceConnectionError',
      },
      guildId: '1',
      level: 50,
      msg: 'playback halted',
    });
  });
});

describe('error serialization', () => {
  it('hides the token in interaction and webhook URLs and drops the request body', () => {
    const webhook = apiError(WEBHOOK_URL);
    const callback = apiError(CALLBACK_URL);

    const loggedWebhook = logged(webhook);
    const loggedCallback = logged(callback);

    expect(loggedWebhook).toMatchObject({
      code: 10_062,
      message: 'Unknown interaction',
      method: 'POST',
      status: 404,
      url: 'https://discord.com/api/v10/webhooks/111111111111111111/[Redacted]/messages/@original',
    });
    expect(loggedCallback.url).toBe(
      'https://discord.com/api/v10/interactions/222222222222222222/[Redacted]/callback?with_response=true',
    );
    expect(loggedWebhook).not.toHaveProperty('requestBody');
    expect(JSON.stringify([loggedWebhook, loggedCallback])).not.toContain(TOKEN);
    expect(JSON.stringify(loggedWebhook)).not.toContain('333333333333333333');
    expect(webhook.url).toBe(WEBHOOK_URL);
    expect(webhook.requestBody.json).toEqual({
      content: 'Queued a song for <@333333333333333333>',
    });
  });

  it('keeps other Discord URLs as they are', () => {
    const url =
      'https://discord.com/api/v10/channels/444444444444444444/messages/555555555555555555';

    expect(logged(new HTTPError(500, 'Internal Server Error', 'PATCH', url, {}))).toMatchObject({
      message: 'Internal Server Error',
      status: 500,
      url,
    });
  });

  it('hides the token in the rate limit bucket of a webhook', () => {
    const error = new RateLimitError({
      global: false,
      hash: 'webhook-hash',
      limit: 5,
      majorParameter: `111111111111111111/${TOKEN}`,
      method: 'PATCH',
      retryAfter: 1000,
      route: '/webhooks/:id/:token/messages/@original',
      scope: 'user',
      sublimitTimeout: 0,
      timeToReset: 1000,
      url: WEBHOOK_URL,
    });

    const serialized = logged(error);

    expect(serialized).toMatchObject({
      majorParameter: '111111111111111111/[Redacted]',
      route: '/webhooks/:id/:token/messages/@original',
    });
    expect(JSON.stringify(serialized)).not.toContain(TOKEN);
  });

  it('hides tokens in grouped and nested errors', () => {
    const wrapper = Object.assign(new Error('reply failed'), { original: apiError(WEBHOOK_URL) });

    const serialized = logged(new AggregateError([apiError(CALLBACK_URL), wrapper], 'all failed'));

    const [grouped, nested] = serialized.aggregateErrors as Record<string, unknown>[];
    expect(JSON.stringify(serialized)).not.toContain(TOKEN);
    expect(grouped?.url).toBe(
      'https://discord.com/api/v10/interactions/222222222222222222/[Redacted]/callback?with_response=true',
    );
    expect(nested?.original).toMatchObject({
      url: 'https://discord.com/api/v10/webhooks/111111111111111111/[Redacted]/messages/@original',
    });
  });

  it('leaves values that are not errors alone', () => {
    const destination = new MemoryDestination();
    const details = { requestBody: 'kept', url: WEBHOOK_URL };

    createLogger('production', destination).error(
      { err: 'not an error', other: details },
      'odd values',
    );

    expect(destination.lines[0]).toMatchObject({ err: 'not an error', other: details });
  });
});

describe(flushLogger, () => {
  it('flushes the destination', async () => {
    const destination = new MemoryDestination();

    await flushLogger(createLogger('production', destination));

    expect(destination.flushCount).toBe(1);
  });
});
