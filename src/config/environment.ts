import { SaturnError } from '../shared/errors.ts';

export const APP_ENVIRONMENTS = ['development', 'production'] as const;

export type AppEnvironment = (typeof APP_ENVIRONMENTS)[number];

export interface Config {
  readonly activityStatus: string | undefined;
  readonly botToken: string;
  readonly environment: AppEnvironment;
  readonly ffmpegPath: string;
  /** Whether Opus sources play without being encoded again. */
  readonly opusPassthrough: boolean;
  readonly youtubeCookieFile: string | undefined;
}

export class ConfigurationError extends SaturnError {}

export function loadConfig(env: Readonly<Record<string, string | undefined>>): Config {
  const problems: string[] = [];

  const botToken = value(env.BOT_TOKEN);
  if (botToken === undefined) problems.push('BOT_TOKEN is required');

  const environment = value(env.APP_ENVIRONMENT) ?? 'production';
  if (!isAppEnvironment(environment)) {
    problems.push(`APP_ENVIRONMENT must be one of: ${APP_ENVIRONMENTS.join(', ')}`);
  }

  const opusPassthrough = booleanValue(env.OPUS_PASSTHROUGH, true);
  if (opusPassthrough === undefined) problems.push('OPUS_PASSTHROUGH must be true or false');

  if (botToken === undefined || opusPassthrough === undefined || !isAppEnvironment(environment)) {
    throw new ConfigurationError(`Invalid configuration: ${problems.join('; ')}`);
  }

  const config = {
    activityStatus: value(env.BOT_ACTIVITY_STATUS),
    environment,
    ffmpegPath: value(env.FFMPEG_PATH) ?? 'ffmpeg',
    opusPassthrough,
    youtubeCookieFile: value(env.YOUTUBE_COOKIE_FILE),
  };
  Object.defineProperty(config, 'botToken', { enumerable: false, value: botToken });
  return Object.freeze(config as Config);
}

function booleanValue(raw: string | undefined, fallback: boolean): boolean | undefined {
  const text = value(raw);
  if (text === undefined) return fallback;
  if (text === 'true') return true;
  if (text === 'false') return false;
  return undefined;
}

function isAppEnvironment(value: string): value is AppEnvironment {
  return (APP_ENVIRONMENTS as readonly string[]).includes(value);
}

function value(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim();
  return trimmed === undefined || trimmed.length === 0 ? undefined : trimmed;
}
