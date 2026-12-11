import { MessageFlags } from 'discord.js';
import type { ButtonInteraction, ChatInputCommandInteraction, Interaction } from 'discord.js';

import {
  ExternalServiceError,
  InvalidTrackUrlError,
  NoAudioFormatError,
  NotInVoiceChannelError,
  NotListeningError,
  PlaybackCancelledError,
  PlayerUnavailableError,
  QueueFullError,
  QueuePositionError,
  RateLimitedError,
  TrackNotFoundError,
  TrackResolutionError,
  TrackUnavailableError,
  UserInputError,
  VoiceChannelUnusableError,
  VoiceConnectionError,
} from '../../application/errors.ts';
import type { VoiceChannelProblem } from '../../application/errors.ts';
import type { NowPlaying } from '../../application/music/GuildPlayer.ts';
import type { PlaybackService } from '../../application/music/PlaybackService.ts';
import type { Logger } from '../../application/ports/Logger.ts';
import type { CommandRegistry } from './CommandRegistry.ts';
import { controlMessage, queueReply, runControl } from './commands.ts';
import type { Control, Reply } from './commands.ts';
import { nextLoopMode, parsePlayerAction } from './playerCard.ts';
import type { PlayerAction } from './playerCard.ts';
import type { CardClaim, CardMessage, PlayerCardPresenter } from './PlayerCardPresenter.ts';
import { CONTROL_FAILED_MESSAGE, EMPTY_QUEUE_MESSAGE, errorEmbed } from './replies.ts';
import type { BotProfile } from './replies.ts';

export interface CommandMetrics {
  recordCommand(name: string): void;
}

export interface InteractionHandlerOptions {
  readonly bot: () => BotProfile;
  readonly cards: PlayerCardPresenter;
  readonly commands: CommandRegistry;
  readonly logger: Logger;
  readonly metrics: CommandMetrics;
  readonly playback: PlaybackService;
}

const UNEXPECTED_ERROR_MESSAGE = 'Something went wrong. Please, try again later';

const VOICE_CHANNEL_MESSAGES: Readonly<Record<VoiceChannelProblem, string>> = {
  afk: 'I cannot play in the AFK channel. Please, join another voice channel',
  full: 'Your voice channel is full',
  'missing-permissions': 'I need permission to connect and speak in your voice channel',
  stage: 'I cannot play in stage channels. Please, join a voice channel',
};

export class InteractionHandler {
  readonly #bot: () => BotProfile;
  readonly #cards: PlayerCardPresenter;
  readonly #commands: CommandRegistry;
  readonly #logger: Logger;
  readonly #metrics: CommandMetrics;
  readonly #playback: PlaybackService;
  readonly #turns = new Map<string, Promise<undefined>>();

  constructor(options: InteractionHandlerOptions) {
    this.#commands = options.commands;
    this.#playback = options.playback;
    this.#bot = options.bot;
    this.#cards = options.cards;
    this.#metrics = options.metrics;
    this.#logger = options.logger;
  }

  async handle(interaction: Interaction): Promise<void> {
    try {
      if (interaction.isChatInputCommand()) await this.#handleCommand(interaction);
      else if (interaction.isButton()) await this.#handleButton(interaction);
    } catch (error) {
      this.#logger.error({ err: error, interactionId: interaction.id }, 'interaction failed');
    }
  }

  #errorReply(error: unknown, logger: Logger): Reply {
    const message = userErrorMessage(error);
    if (message === undefined) logger.error({ err: error }, 'command failed');
    else if (error instanceof UserInputError) logger.info({ err: error }, 'command rejected');
    else if (error instanceof ExternalServiceError) logger.warn({ err: error }, 'command failed');
    else logger.info({ err: error }, 'command cancelled');
    return { embeds: [errorEmbed(this.#bot(), message ?? UNEXPECTED_ERROR_MESSAGE)] };
  }

  /**
   * Executes once `acknowledgement` succeeded and the previous deferred command
   * of the guild has been executed, so commands reach the player in arrival
   * order however long Discord takes to acknowledge each one.
   */
  async #executeInTurn(
    guildId: string,
    acknowledgement: Promise<unknown>,
    execute: () => Promise<Reply> | Reply,
  ): Promise<Reply> {
    acknowledgement.catch(() => undefined);
    const previous = this.#turns.get(guildId);
    const { promise: turn, resolve: release } = Promise.withResolvers<undefined>();
    this.#turns.set(guildId, turn);
    try {
      await previous;
      await acknowledgement;
      const reply = execute();
      release(undefined);
      return await reply;
    } finally {
      release(undefined);
      if (this.#turns.get(guildId) === turn) this.#turns.delete(guildId);
    }
  }

  /**
   * A press on the live player card updates it in place; a press on any other
   * message, such as a reply sent before the card existed, gets a private
   * confirmation. Only failures are reported privately on the card.
   */
  async #handleButton(interaction: ButtonInteraction): Promise<void> {
    const logger = this.#logger.child({
      guildId: interaction.guildId,
      interactionId: interaction.id,
    });
    const target = parsePlayerAction(interaction.customId);
    if (target?.guildId !== interaction.guildId) {
      logger.warn({ customId: interaction.customId }, 'rejected playback control');
      await this.#respond(interaction, privately(CONTROL_FAILED_MESSAGE), logger);
      return;
    }
    const { action, guildId } = target;
    if (action === 'queue') {
      const reply = queueReply(this.#bot(), this.#playback, guildId);
      await this.#respond(interaction, { ...reply, ephemeral: true }, logger);
      return;
    }
    const control = toControl(action, this.#playback.nowPlaying(guildId));
    if (control === undefined) {
      await this.#respond(interaction, privately(CONTROL_FAILED_MESSAGE), logger);
      return;
    }
    const live = this.#cards.isLive(guildId, interaction.message.id);
    const voiceChannelId = interaction.inCachedGuild()
      ? (interaction.member.voice.channelId ?? undefined)
      : undefined;
    let changed: boolean;
    try {
      changed = runControl({ cards: this.#cards, playback: this.#playback }, control, {
        guildId,
        userId: interaction.user.id,
        voiceChannelId,
      });
    } catch (error) {
      if (!(error instanceof UserInputError)) throw error;
      logger.info({ control: action, err: error }, 'command rejected');
      const message = userErrorMessage(error) ?? CONTROL_FAILED_MESSAGE;
      await this.#respond(interaction, privately(message), logger);
      return;
    }
    if (!changed) {
      const message = control.kind === 'shuffle' ? EMPTY_QUEUE_MESSAGE : CONTROL_FAILED_MESSAGE;
      await this.#respond(interaction, privately(message), logger);
    } else if (live) {
      await this.#updateCard(interaction, guildId, control, logger);
    } else {
      await this.#respond(interaction, privately(controlMessage(control)), logger);
    }
  }

  async #handleCommand(interaction: ChatInputCommandInteraction): Promise<void> {
    const logger = this.#logger.child({
      command: interaction.commandName,
      guildId: interaction.guildId,
      interactionId: interaction.id,
    });
    const command = this.#commands.get(interaction.commandName);
    if (command === undefined) {
      logger.warn({}, 'unknown command');
      await this.#respond(interaction, { content: 'Unknown command', ephemeral: true }, logger);
      return;
    }
    if (!interaction.inCachedGuild()) {
      const reply = { content: 'This command can only be used in a server', ephemeral: true };
      await this.#respond(interaction, reply, logger);
      return;
    }

    this.#metrics.recordCommand(command.definition.name);
    const execute = (): Promise<Reply> | Reply =>
      command.execute({
        channelId: interaction.channelId,
        guildId: interaction.guildId,
        integerOption: (name) => interaction.options.getInteger(name) ?? undefined,
        option: (name) => interaction.options.getString(name) ?? undefined,
        userId: interaction.user.id,
        voiceChannelId: interaction.member.voice.channelId ?? undefined,
      });
    let reply: Reply;
    try {
      reply = await (command.defer === true
        ? this.#executeInTurn(interaction.guildId, interaction.deferReply(), execute)
        : execute());
    } catch (error) {
      reply = this.#errorReply(error, logger);
    }
    await this.#respond(interaction, reply, logger);
  }

  async #respond(
    interaction: ButtonInteraction | ChatInputCommandInteraction,
    reply: Reply,
    logger: Logger,
  ): Promise<void> {
    const { card, ephemeral = false, ...message } = reply;
    if (card !== undefined) {
      const sent = await this.#sendCard(interaction, card, logger);
      if (sent || (message.content === undefined && message.embeds === undefined)) return;
    }
    const flags = ephemeral ? { flags: MessageFlags.Ephemeral as const } : {};
    try {
      if (interaction.deferred) await interaction.editReply(message);
      else await interaction.reply({ ...message, ...flags });
    } catch (error) {
      logger.error({ err: error }, 'failed to respond to interaction');
    }
  }

  async #sendCard(
    interaction: ButtonInteraction | ChatInputCommandInteraction,
    card: CardClaim,
    logger: Logger,
  ): Promise<boolean> {
    let message: CardMessage | undefined;
    try {
      if (interaction.deferred) {
        message = await interaction.editReply(card.payload);
      } else {
        const response = await interaction.reply({ ...card.payload, withResponse: true });
        message = response.resource?.message ?? undefined;
      }
      return true;
    } catch (error) {
      logger.warn({ err: error }, 'player card reply failed');
      return false;
    } finally {
      card.settle(message);
    }
  }

  /** Skips and stops replace the card soon, so only other controls render it here. */
  async #updateCard(
    interaction: ButtonInteraction,
    guildId: string,
    control: Control,
    logger: Logger,
  ): Promise<void> {
    const payload =
      control.kind === 'skip' || control.kind === 'stop'
        ? undefined
        : this.#cards.respond(guildId, interaction.message.id);
    try {
      await (payload === undefined ? interaction.deferUpdate() : interaction.update(payload));
    } catch (error) {
      if (payload !== undefined) this.#cards.refresh(guildId);
      logger.error({ err: error }, 'failed to respond to interaction');
    }
  }
}

export function userErrorMessage(error: unknown): string | undefined {
  if (error instanceof InvalidTrackUrlError) {
    return 'Invalid YouTube URL. Please provide a valid YouTube link';
  }
  if (error instanceof TrackNotFoundError) {
    return 'No YouTube video matches your search. Please, try other words';
  }
  if (error instanceof NoAudioFormatError) {
    return 'No suitable audio track was found for this video';
  }
  if (error instanceof TrackUnavailableError || error instanceof TrackResolutionError) {
    return 'Something went wrong while searching your song. Please, try again later';
  }
  if (error instanceof VoiceChannelUnusableError) return VOICE_CHANNEL_MESSAGES[error.problem];
  if (error instanceof NotInVoiceChannelError || error instanceof VoiceConnectionError) {
    return 'Something went wrong while trying to join the party. Please, try again later';
  }
  if (error instanceof NotListeningError) {
    return 'You need to be in my voice channel to do that';
  }
  if (error instanceof RateLimitedError) {
    const seconds = Math.ceil(error.retryAfterMs / 1000);
    return `You are adding songs too quickly. Please, try again in ${seconds} ${seconds === 1 ? 'second' : 'seconds'}`;
  }
  if (error instanceof QueueFullError) {
    return `The queue is full (${error.limit} songs). Please, try again later`;
  }
  if (error instanceof QueuePositionError) {
    if (error.size === 0) return EMPTY_QUEUE_MESSAGE;
    return `There is no song at that position. The queue has ${error.size} ${error.size === 1 ? 'song' : 'songs'}`;
  }
  if (error instanceof PlaybackCancelledError) {
    return 'Playback was stopped before your song could be added';
  }
  if (error instanceof PlayerUnavailableError) {
    return 'Saturn is shutting down. Please, try again later';
  }
  return undefined;
}

function privately(content: string): Reply {
  return { content, ephemeral: true };
}

function toControl(
  action: Exclude<PlayerAction, 'queue'>,
  current: NowPlaying | undefined,
): Control | undefined {
  if (action !== 'loop') return { kind: action };
  return current === undefined ? undefined : { kind: 'loop', mode: nextLoopMode(current.loop) };
}
