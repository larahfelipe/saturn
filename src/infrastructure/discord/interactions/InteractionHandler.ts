import { MessageFlags } from 'discord.js';
import type {
  AutocompleteInteraction,
  ButtonInteraction,
  ChatInputCommandInteraction,
  CommandInteraction,
  Interaction,
  MessageContextMenuCommandInteraction,
  StringSelectMenuInteraction,
} from 'discord.js';

import type { PlaybackService } from '../../../application/music/PlaybackService.ts';
import type { Logger } from '../../../application/ports/Logger.ts';
import type { BotProfile } from '../BotProfile.ts';
import type { CommandRegistry } from '../commands/CommandRegistry.ts';
import { STALE_CONTROL_MESSAGE, UNEXPECTED_ERROR_MESSAGE } from '../copy/messages.ts';
import { parsePlayerAction } from '../customIds/playerCustomId.ts';
import { parseQueuePage } from '../customIds/queuePageCustomId.ts';
import { parseRequestAction } from '../customIds/requestCustomId.ts';
import { parseSuggestionGuild } from '../customIds/suggestionCustomId.ts';
import type { PlayerCardPresenter } from '../presenters/PlayerCardPresenter.ts';
import { privately } from '../Reply.ts';
import { answerAutocomplete } from './answerAutocomplete.ts';
import type { CommandMetrics } from './CommandMetrics.ts';
import { GuildTurns } from './GuildTurns.ts';
import { commandOrigin, messageText, pickedValue } from './interactionData.ts';
import type { InteractionDependencies } from './InteractionDependencies.ts';
import type { ComponentInteraction } from './interactionKinds.ts';
import { pressPlayerControl } from './pressPlayerControl.ts';
import { queueSuggestion } from './queueSuggestion.ts';
import { respond } from './respond.ts';
import { restartEndedSession } from './restartEndedSession.ts';
import { runCommand } from './runCommand.ts';
import { showQueue } from './showQueue.ts';
import { showSuggestions } from './showSuggestions.ts';
import { swapRequest } from './swapRequest.ts';
import { turnQueuePage } from './turnQueuePage.ts';
import { undoRequest } from './undoRequest.ts';

export interface InteractionHandlerOptions {
  readonly bot: () => BotProfile;
  readonly cards: PlayerCardPresenter;
  readonly commands: CommandRegistry;
  readonly logger: Logger;
  readonly metrics: CommandMetrics;
  readonly playback: PlaybackService;
}

export class InteractionHandler {
  readonly #commands: CommandRegistry;
  readonly #dependencies: InteractionDependencies;
  readonly #logger: Logger;

  constructor({ bot, cards, commands, logger, metrics, playback }: InteractionHandlerOptions) {
    this.#commands = commands;
    this.#dependencies = { bot, cards, metrics, playback, turns: new GuildTurns() };
    this.#logger = logger;
  }

  async handle(interaction: Interaction): Promise<void> {
    try {
      if (interaction.isAutocomplete()) await this.#handleAutocomplete(interaction);
      else if (interaction.isChatInputCommand()) await this.#handleCommand(interaction);
      else if (interaction.isMessageContextMenuCommand()) {
        await this.#handleMessageCommand(interaction);
      } else if (interaction.isButton()) await this.#handleButton(interaction);
      else if (interaction.isStringSelectMenu()) await this.#handleSelect(interaction);
    } catch (error) {
      this.#logger.error({ err: error, interactionId: interaction.id }, 'interaction failed');
      await this.#apologize(interaction);
    }
  }

  /** Answers privately an interaction that failed before anything answered it. */
  async #apologize(interaction: Interaction): Promise<void> {
    if (!interaction.isRepliable() || interaction.deferred || interaction.replied) return;
    try {
      await interaction.reply({ content: UNEXPECTED_ERROR_MESSAGE, flags: MessageFlags.Ephemeral });
    } catch (error) {
      this.#logger.error(
        { err: error, interactionId: interaction.id },
        'failed to respond to interaction',
      );
    }
  }

  #commandLogger(interaction: AutocompleteInteraction | CommandInteraction): Logger {
    return this.#logger.child({
      command: interaction.commandName,
      guildId: interaction.guildId,
      interactionId: interaction.id,
    });
  }

  #componentLogger(interaction: ComponentInteraction): Logger {
    return this.#logger.child({
      guildId: interaction.guildId,
      interactionId: interaction.id,
    });
  }

  async #handleAutocomplete(interaction: AutocompleteInteraction): Promise<void> {
    const logger = this.#commandLogger(interaction);
    const command = this.#commands.get(interaction.commandName);
    await answerAutocomplete(interaction, command, logger);
  }

  async #handleButton(interaction: ButtonInteraction): Promise<void> {
    const logger = this.#componentLogger(interaction);
    const request = parseRequestAction(interaction.customId);
    if (request?.action === 'undo' && request.guildId === interaction.guildId) {
      await undoRequest(interaction, request, this.#dependencies, logger);
      return;
    }
    const queuePage = parseQueuePage(interaction.customId);
    if (queuePage?.guildId === interaction.guildId) {
      await turnQueuePage(interaction, queuePage, this.#dependencies, logger);
      return;
    }
    const target = parsePlayerAction(interaction.customId);
    if (target?.guildId !== interaction.guildId) {
      logger.warn({ customId: interaction.customId }, 'rejected playback control');
      await respond(interaction, privately(STALE_CONTROL_MESSAGE), logger);
      return;
    }
    const { action, guildId } = target;
    if (action === 'queue') {
      await showQueue(interaction, guildId, this.#dependencies, logger);
      return;
    }
    if (action === 'similar') {
      await showSuggestions(interaction, guildId, this.#dependencies, logger);
      return;
    }
    if (action === 'radio' || action === 'replay') {
      await restartEndedSession(interaction, action, guildId, this.#dependencies, logger);
      return;
    }
    await pressPlayerControl(interaction, action, guildId, this.#dependencies, logger);
  }

  async #handleCommand(interaction: ChatInputCommandInteraction): Promise<void> {
    const logger = this.#commandLogger(interaction);
    const command = this.#commands.get(interaction.commandName);
    await runCommand(
      interaction,
      command,
      (cached) => ({
        ...commandOrigin(cached),
        integerOption: (name) => cached.options.getInteger(name) ?? undefined,
        option: (name) => cached.options.getString(name) ?? undefined,
      }),
      this.#dependencies,
      logger,
    );
  }

  async #handleMessageCommand(interaction: MessageContextMenuCommandInteraction): Promise<void> {
    const logger = this.#commandLogger(interaction);
    const command = this.#commands.messageCommand(interaction.commandName);
    await runCommand(
      interaction,
      command,
      (cached) => ({ ...commandOrigin(cached), text: messageText(cached.targetMessage) }),
      this.#dependencies,
      logger,
    );
  }

  /**
   * The request picker is on the reply to a request, or on a private message
   * after the player card; the suggestion picker is on a private message.
   */
  async #handleSelect(interaction: StringSelectMenuInteraction): Promise<void> {
    const logger = this.#componentLogger(interaction);
    const suggestionGuild = parseSuggestionGuild(interaction.customId);
    if (suggestionGuild !== undefined) {
      await queueSuggestion(interaction, suggestionGuild, this.#dependencies, logger);
      return;
    }
    const target = parseRequestAction(interaction.customId);
    const query = pickedValue(interaction);
    if (
      query === undefined ||
      target?.action !== 'swap' ||
      target.guildId !== interaction.guildId
    ) {
      logger.warn({ customId: interaction.customId }, 'rejected request change');
      await respond(interaction, privately(STALE_CONTROL_MESSAGE), logger);
      return;
    }
    await swapRequest(interaction, target, query, this.#dependencies, logger);
  }
}
