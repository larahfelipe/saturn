const PLAYER_ACTIONS = [
  'autoplay',
  'loop',
  'pause',
  'previous',
  'queue',
  'radio',
  'replay',
  'resume',
  'shuffle',
  'similar',
  'skip',
  'stop',
] as const;
const CUSTOM_ID_PATTERN = /^player:([a-z]+):(\d{17,20})$/;
/** Buttons on replies sent before the player card existed, which members may still press. */
const LEGACY_ID_PATTERN = /^([a-z]+)_(\d{17,20})$/;
const LEGACY_ACTIONS: ReadonlyMap<string, PlayerAction> = new Map([
  ['pause', 'pause'],
  ['skip', 'skip'],
  ['stop', 'stop'],
  ['unpause', 'resume'],
]);

export type PlayerAction = (typeof PLAYER_ACTIONS)[number];

export interface PlayerTarget {
  readonly action: PlayerAction;
  readonly guildId: string;
}

export type SessionAction = Extract<PlayerAction, 'radio' | 'replay'>;

export function parsePlayerAction(customId: string): PlayerTarget | undefined {
  const [, legacyName = '', legacyGuildId] = LEGACY_ID_PATTERN.exec(customId) ?? [];
  const legacyAction = LEGACY_ACTIONS.get(legacyName);
  if (legacyAction !== undefined && legacyGuildId !== undefined) {
    return { action: legacyAction, guildId: legacyGuildId };
  }
  const [, action, guildId] = CUSTOM_ID_PATTERN.exec(customId) ?? [];
  if (action === undefined || guildId === undefined || !isPlayerAction(action)) return undefined;
  return { action, guildId };
}

export function playerCustomId(action: PlayerAction, guildId: string): string {
  return `player:${action}:${guildId}`;
}

function isPlayerAction(value: string): value is PlayerAction {
  return (PLAYER_ACTIONS as readonly string[]).includes(value);
}
