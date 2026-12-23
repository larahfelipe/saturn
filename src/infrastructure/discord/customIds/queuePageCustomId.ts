const CUSTOM_ID_PATTERN = /^queue:(\d{1,5}):(\d{17,20})$/u;

export interface QueuePageTarget {
  readonly guildId: string;
  readonly page: number;
}

export function parseQueuePage(customId: string): QueuePageTarget | undefined {
  const [, page, guildId] = CUSTOM_ID_PATTERN.exec(customId) ?? [];
  if (page === undefined || guildId === undefined) return undefined;
  return { guildId, page: Number(page) };
}

export function queuePageCustomId(guildId: string, page: number): string {
  return `queue:${page}:${guildId}`;
}
