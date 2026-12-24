const CUSTOM_ID_PATTERN =
  /^request:(swap|undo):(\d{17,20}):([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})$/u;

export type RequestAction = 'swap' | 'undo';

export interface RequestTarget {
  readonly action: RequestAction;
  readonly guildId: string;
  readonly requestId: string;
}

export function parseRequestAction(customId: string): RequestTarget | undefined {
  const [, action, guildId, requestId] = CUSTOM_ID_PATTERN.exec(customId) ?? [];
  if (guildId === undefined || requestId === undefined) return undefined;
  if (action !== 'swap' && action !== 'undo') return undefined;
  return { action, guildId, requestId };
}

export function requestCustomId(action: RequestAction, guildId: string, requestId: string): string {
  return `request:${action}:${guildId}:${requestId}`;
}
