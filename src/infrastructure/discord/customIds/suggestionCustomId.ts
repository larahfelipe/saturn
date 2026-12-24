const CUSTOM_ID_PATTERN = /^similar:(\d{17,20})$/u;

export function parseSuggestionGuild(customId: string): string | undefined {
  return CUSTOM_ID_PATTERN.exec(customId)?.[1];
}

export function suggestionCustomId(guildId: string): string {
  return `similar:${guildId}`;
}
