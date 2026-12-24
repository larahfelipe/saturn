import type {
  ButtonInteraction,
  CommandInteraction,
  StringSelectMenuInteraction,
} from 'discord.js';

export type ComponentInteraction = ButtonInteraction | StringSelectMenuInteraction;

export type RepliableInteraction = CommandInteraction | ComponentInteraction;
