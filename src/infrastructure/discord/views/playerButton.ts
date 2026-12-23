import { ComponentType } from 'discord.js';
import type { APIButtonComponent, ButtonStyle } from 'discord.js';

import { playerCustomId } from '../customIds/playerCustomId.ts';
import type { PlayerAction } from '../customIds/playerCustomId.ts';

export function playerButton(
  guildId: string,
  action: PlayerAction,
  emoji: string,
  label: string,
  style: ButtonStyle.Danger | ButtonStyle.Primary | ButtonStyle.Secondary | ButtonStyle.Success,
  disabled = false,
): APIButtonComponent {
  return {
    custom_id: playerCustomId(action, guildId),
    ...(disabled && { disabled }),
    emoji: { name: emoji },
    label,
    style,
    type: ComponentType.Button,
  };
}
