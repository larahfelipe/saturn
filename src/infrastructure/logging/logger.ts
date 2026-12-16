import pino from 'pino';

import type { AppEnvironment } from '../../config/environment.ts';

const REDACTED_PATHS = ['token', 'botToken', 'authorization', 'cookie'].flatMap((key) => [
  key,
  `*.${key}`,
]);

/**
 * Interaction and webhook URLs carry a token that lets anyone answer or edit
 * the bot's replies until it expires.
 */
const URL_TOKEN_PATTERN = /(\/(?:interactions|webhooks)\/\d+\/)[^/?#]+/gu;
const MAJOR_PARAMETER_TOKEN_PATTERN = /^(\d+\/).+$/u;

const SERIALIZED_ERROR_PROTOTYPE: unknown = Object.getPrototypeOf(
  pino.stdSerializers.err(new Error('prototype probe')),
);

export function createLogger(
  environment: AppEnvironment,
  destination?: pino.DestinationStream,
): pino.Logger {
  return pino(
    {
      level: environment === 'development' ? 'debug' : 'info',
      redact: { censor: '[Redacted]', paths: REDACTED_PATHS },
      serializers: { err: serializeError },
    },
    destination,
  );
}

export function flushLogger(logger: pino.Logger): Promise<void> {
  return new Promise((resolve) => {
    logger.flush(() => {
      resolve();
    });
  });
}

/**
 * Only the objects pino created are changed; other values are the error's
 * own and must stay as they are.
 */
function isSerializedError(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    Object.getPrototypeOf(value) === SERIALIZED_ERROR_PROTOTYPE
  );
}

function scrub(serialized: unknown): void {
  if (!isSerializedError(serialized)) return;
  delete serialized.requestBody;
  if (typeof serialized.url === 'string') {
    serialized.url = serialized.url.replaceAll(URL_TOKEN_PATTERN, '$1[Redacted]');
  }
  if (typeof serialized.majorParameter === 'string') {
    serialized.majorParameter = serialized.majorParameter.replace(
      MAJOR_PARAMETER_TOKEN_PATTERN,
      '$1[Redacted]',
    );
  }
  for (const value of Object.values(serialized)) {
    if (Array.isArray(value)) for (const item of value) scrub(item);
    else scrub(value);
  }
}

/**
 * Serializes errors as pino does, then hides the token in Discord request URLs
 * and drops the request body, which repeats the payload the bot sent.
 */
function serializeError(error: unknown): unknown {
  const serialized: unknown = pino.stdSerializers.err(error as Error);
  scrub(serialized);
  return serialized;
}
