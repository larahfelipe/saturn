import { escapeMarkdown, MessageFlags } from 'discord.js';
import type {
  AutocompleteInteraction,
  ButtonInteraction,
  ChatInputCommandInteraction,
  CommandInteraction,
  Interaction,
  Message,
  MessageContextMenuCommandInteraction,
  StringSelectMenuInteraction,
} from 'discord.js';

import {
  AlreadyPlayingError,
  EmptyPlaylistError,
  ExternalServiceError,
  InvalidTrackUrlError,
  NoAudioFormatError,
  NoPreviousTrackError,
  NoSuggestionsError,
  NotInVoiceChannelError,
  NotListeningError,
  NotRequesterError,
  PlaybackCancelledError,
  PlayerUnavailableError,
  QueueFullError,
  QueuePositionError,
  RateLimitedError,
  RequestNotFoundError,
  SeekPositionError,
  SeekUnavailableError,
  TrackNotFoundError,
  TrackResolutionError,
  TrackUnavailableError,
  UserInputError,
  VoiceChannelUnusableError,
  VoiceConnectionError,
} from '../../application/errors.ts';
import type { VoiceChannelProblem } from '../../application/errors.ts';
import type {
  NowPlaying,
  PlayResult,
  SwapResult,
  Withdrawal,
} from '../../application/music/GuildPlayer.ts';
import type { PlaybackService, Suggestions } from '../../application/music/PlaybackService.ts';
import type { Logger } from '../../application/ports/Logger.ts';
import type { Track } from '../../domain/music/Track.ts';
import type { CommandRegistry } from './CommandRegistry.ts';
import {
  controlMessage,
  privately,
  queueReply,
  redundantMessage,
  restartSession,
  runControl,
  unchangedMessage,
  withdrawRequest,
} from './commands.ts';
import type {
  AutocompleteChoice,
  CommandOrigin,
  CommandRunner,
  Control,
  Reply,
} from './commands.ts';
import { nextLoopMode, parsePlayerAction } from './playerCard.ts';
import type { PlayerAction, SessionAction } from './playerCard.ts';
import type { CardClaim, CardMessage, PlayerCardPresenter } from './PlayerCardPresenter.ts';
import { parseQueuePage } from './queuePanel.ts';
import type { QueuePageTarget } from './queuePanel.ts';
import {
  CONTROL_FAILED_MESSAGE,
  EMPTY_QUEUE_MESSAGE,
  formatDuration,
  IDLE_MESSAGE,
  NOT_IN_VOICE_CHANNEL_MESSAGE,
  nowPlayingEmbed,
  queuedEmbed,
  STALE_CONTROL_MESSAGE,
  startText,
  TRACK_FAILURE_REASONS,
  trackLink,
  withdrawnEmbed,
} from './replies.ts';
import type { BotProfile } from './replies.ts';
import { alternativeOption, parseRequestAction, requestRows, trackOption } from './requestPanel.ts';
import type { RequestTarget } from './requestPanel.ts';
import { parseSuggestionGuild, suggestionRows } from './suggestionPanel.ts';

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

type ComponentInteraction = ButtonInteraction | StringSelectMenuInteraction;

type NamedRunner<Context> = CommandRunner<Context> & {
  readonly definition: { readonly name: string };
};

type RepliableInteraction = CommandInteraction | ComponentInteraction;

const UNEXPECTED_ERROR_MESSAGE = 'Something went wrong. Please try again later';
const NO_SUGGESTIONS_MESSAGE = 'YouTube Music has no new songs like this one right now';
const SUGGESTIONS_FAILED_MESSAGE =
  'Something went wrong while looking for similar songs. Please try again later';

const VOICE_CHANNEL_MESSAGES: Readonly<Record<VoiceChannelProblem, string>> = {
  afk: 'I cannot play in the AFK channel. Join another voice channel, then try again',
  full: 'Your voice channel is full',
  'missing-permissions': 'I need permission to connect and speak in your voice channel',
  stage: 'I cannot play in stage channels. Join a voice channel, then try again',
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

  #errorReply(error: unknown, logger: Logger): Reply {
    const message = userErrorMessage(error);
    if (message === undefined) logger.error({ err: error }, 'command failed');
    else if (error instanceof UserInputError) logger.info({ err: error }, 'command rejected');
    else if (error instanceof ExternalServiceError) logger.warn({ err: error }, 'command failed');
    else logger.info({ err: error }, 'command cancelled');
    return privately(message ?? UNEXPECTED_ERROR_MESSAGE);
  }

  /**
   * Executes once `acknowledgement` succeeded and the previous deferred command
   * of the guild has been executed, so commands reach the player in arrival
   * order however long Discord takes to acknowledge each one.
   */
  async #executeInTurn<T>(
    guildId: string,
    acknowledgement: Promise<unknown>,
    execute: () => Promise<T> | T,
  ): Promise<T> {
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

  async #followUp(
    interaction: RepliableInteraction,
    reply: Omit<Reply, 'card' | 'followUp'>,
    logger: Logger,
  ): Promise<void> {
    const { ephemeral = false, ...message } = reply;
    const flags = ephemeral ? { flags: MessageFlags.Ephemeral as const } : {};
    try {
      await interaction.followUp({ ...message, ...flags });
    } catch (error) {
      logger.error({ err: error }, 'failed to respond to interaction');
    }
  }

  /** Offers no choices when the command has none, or fails to find any. */
  async #handleAutocomplete(interaction: AutocompleteInteraction): Promise<void> {
    const logger = this.#logger.child({
      command: interaction.commandName,
      guildId: interaction.guildId,
      interactionId: interaction.id,
    });
    const command = this.#commands.get(interaction.commandName);
    let choices: readonly AutocompleteChoice[] = [];
    if (command?.autocomplete !== undefined && interaction.inCachedGuild()) {
      const { name, value } = interaction.options.getFocused(true);
      try {
        choices = await command.autocomplete({
          guildId: interaction.guildId,
          option: { name, value },
          userId: interaction.user.id,
        });
      } catch (error) {
        logger.error({ err: error }, 'autocomplete failed');
      }
    }
    try {
      await interaction.respond(choices);
    } catch (error) {
      logger.warn({ err: error }, 'failed to respond to autocomplete');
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
    const request = parseRequestAction(interaction.customId);
    if (request?.action === 'undo' && request.guildId === interaction.guildId) {
      await this.#handleUndo(interaction, request, logger);
      return;
    }
    const queuePage = parseQueuePage(interaction.customId);
    if (queuePage?.guildId === interaction.guildId) {
      await this.#turnQueuePage(interaction, queuePage, logger);
      return;
    }
    const target = parsePlayerAction(interaction.customId);
    if (target?.guildId !== interaction.guildId) {
      logger.warn({ customId: interaction.customId }, 'rejected playback control');
      await this.#respond(interaction, privately(STALE_CONTROL_MESSAGE), logger);
      return;
    }
    const { action, guildId } = target;
    if (action === 'queue') {
      const reply = queueReply(this.#bot(), this.#playback, guildId);
      await this.#respond(interaction, { ...reply, ephemeral: true }, logger);
      return;
    }
    if (action === 'similar') {
      await this.#showSuggestions(interaction, guildId, logger);
      return;
    }
    if (action === 'radio' || action === 'replay') {
      await this.#restartSession(interaction, action, guildId, logger);
      return;
    }
    const before = this.#playback.nowPlaying(guildId);
    const control = toControl(action, before);
    if (control === undefined) {
      await this.#respond(interaction, privately(IDLE_MESSAGE), logger);
      return;
    }
    const live = this.#cards.isLive(guildId, interaction.message.id);
    let changed: boolean;
    try {
      changed = runControl({ cards: this.#cards, playback: this.#playback }, control, {
        guildId,
        userId: interaction.user.id,
        voiceChannelId: voiceChannelOf(interaction),
      });
    } catch (error) {
      if (!(error instanceof UserInputError)) throw error;
      logger.info({ control: action, err: error }, 'command rejected');
      const message = userErrorMessage(error) ?? CONTROL_FAILED_MESSAGE;
      await this.#respond(interaction, privately(message), logger);
      return;
    }
    if (!changed) {
      const message = unchangedMessage(control, this.#playback.nowPlaying(guildId));
      await this.#respond(interaction, privately(message), logger);
    } else if (live) {
      await this.#updateCard(interaction, guildId, control, logger);
    } else {
      const message = redundantMessage(control, before) ?? controlMessage(control);
      await this.#respond(interaction, privately(message), logger);
    }
  }

  async #handleCommand(interaction: ChatInputCommandInteraction): Promise<void> {
    const command = this.#commands.get(interaction.commandName);
    await this.#runCommand(interaction, command, (cached) => ({
      ...commandOrigin(cached),
      integerOption: (name) => cached.options.getInteger(name) ?? undefined,
      option: (name) => cached.options.getString(name) ?? undefined,
    }));
  }

  async #handleMessageCommand(interaction: MessageContextMenuCommandInteraction): Promise<void> {
    const command = this.#commands.messageCommand(interaction.commandName);
    await this.#runCommand(interaction, command, (cached) => ({
      ...commandOrigin(cached),
      text: messageText(cached.targetMessage),
    }));
  }

  /**
   * The request picker is on the reply to a request, or on a private message
   * after the player card; the suggestion picker is on a private message.
   */
  async #handleSelect(interaction: StringSelectMenuInteraction): Promise<void> {
    const logger = this.#logger.child({
      guildId: interaction.guildId,
      interactionId: interaction.id,
    });
    const suggestionGuild = parseSuggestionGuild(interaction.customId);
    if (suggestionGuild !== undefined) {
      await this.#queueSuggestion(interaction, suggestionGuild, logger);
      return;
    }
    const target = parseRequestAction(interaction.customId);
    const query = pickedValue(interaction);
    const { options } = interaction.component;
    if (
      query === undefined ||
      target?.action !== 'swap' ||
      target.guildId !== interaction.guildId
    ) {
      logger.warn({ customId: interaction.customId }, 'rejected request change');
      await this.#respond(interaction, privately(STALE_CONTROL_MESSAGE), logger);
      return;
    }
    const { guildId, requestId } = target;
    try {
      await interaction.deferUpdate();
    } catch (error) {
      logger.error({ err: error }, 'failed to respond to interaction');
      return;
    }
    let result: SwapResult;
    try {
      result = await this.#playback.swap({
        guildId,
        query,
        requestId,
        userId: interaction.user.id,
        voiceChannelId: voiceChannelOf(interaction),
      });
    } catch (error) {
      await this.#followUp(
        interaction,
        { ...this.#errorReply(error, logger), ephemeral: true },
        logger,
      );
      return;
    }
    const ephemeral = interaction.message.flags.has(MessageFlags.Ephemeral);
    const components = requestRows({
      guildId,
      options: [trackOption(result.previous), ...options.filter(({ value }) => value !== query)],
      requestId,
      undo: !ephemeral,
    });
    const reply = ephemeral
      ? { components, content: swappedText(result) }
      : { components, embeds: [swappedEmbed(result)] };
    try {
      await interaction.editReply(reply);
    } catch (error) {
      logger.error({ err: error }, 'failed to respond to interaction');
    }
  }

  async #handleUndo(
    interaction: ButtonInteraction,
    { guildId, requestId }: RequestTarget,
    logger: Logger,
  ): Promise<void> {
    let withdrawal: Withdrawal;
    try {
      withdrawal = withdrawRequest({ cards: this.#cards, playback: this.#playback }, requestId, {
        guildId,
        userId: interaction.user.id,
        voiceChannelId: voiceChannelOf(interaction),
      });
    } catch (error) {
      if (!(error instanceof UserInputError)) throw error;
      logger.info({ control: 'undo', err: error }, 'command rejected');
      const message = userErrorMessage(error) ?? CONTROL_FAILED_MESSAGE;
      await this.#respond(interaction, privately(message), logger);
      return;
    }
    try {
      await interaction.update({
        components: [],
        embeds: [withdrawnEmbed(this.#bot(), withdrawal)],
      });
    } catch (error) {
      logger.error({ err: error }, 'failed to respond to interaction');
    }
  }

  async #queueSuggestion(
    interaction: StringSelectMenuInteraction,
    guildId: string,
    logger: Logger,
  ): Promise<void> {
    const query = pickedValue(interaction);
    if (query === undefined || guildId !== interaction.guildId) {
      logger.warn({ customId: interaction.customId }, 'rejected suggestion');
      await this.#respond(interaction, privately(STALE_CONTROL_MESSAGE), logger);
      return;
    }
    try {
      await interaction.deferUpdate();
    } catch (error) {
      logger.error({ err: error }, 'failed to respond to interaction');
      return;
    }
    let result: PlayResult;
    try {
      result = await this.#executeInTurn(guildId, Promise.resolve(), () =>
        this.#playback.play({
          guildId,
          query,
          requestedBy: interaction.user.id,
          voiceChannelId: voiceChannelOf(interaction),
        }),
      );
    } catch (error) {
      await this.#followUp(
        interaction,
        { ...this.#errorReply(error, logger), ephemeral: true },
        logger,
      );
      return;
    }
    this.#cards.useChannel(guildId, interaction.channelId);
    const others = interaction.component.options.filter(({ value }) => value !== query);
    try {
      await interaction.editReply({
        components: suggestionRows(guildId, others),
        content: pickedText(result),
      });
    } catch (error) {
      logger.error({ err: error }, 'failed to respond to interaction');
    }
  }

  /**
   * A deferred reply keeps the visibility it was deferred with, so a private
   * answer replaces a public one, or edits it when it cannot be deleted.
   */
  async #replacePublicReply(
    interaction: RepliableInteraction,
    message: Omit<Reply, 'card' | 'ephemeral' | 'followUp'>,
    logger: Logger,
  ): Promise<void> {
    try {
      await interaction.deleteReply();
    } catch (error) {
      logger.warn({ err: error }, 'failed to delete the public reply');
      await interaction.editReply(message);
      return;
    }
    await interaction.followUp({ ...message, flags: MessageFlags.Ephemeral });
  }

  async #respond(interaction: RepliableInteraction, reply: Reply, logger: Logger): Promise<void> {
    const { followUp, ...first } = reply;
    const responded = await this.#respondOnce(interaction, first, logger);
    if (responded && followUp !== undefined) await this.#followUp(interaction, followUp, logger);
  }

  async #respondOnce(
    interaction: RepliableInteraction,
    reply: Omit<Reply, 'followUp'>,
    logger: Logger,
  ): Promise<boolean> {
    const { card, ephemeral = false, ...message } = reply;
    if (card !== undefined) {
      const sent = await this.#sendCard(interaction, card, logger);
      if (sent || (message.content === undefined && message.embeds === undefined)) return sent;
    }
    const flags = ephemeral ? { flags: MessageFlags.Ephemeral as const } : {};
    try {
      if (!interaction.deferred) await interaction.reply({ ...message, ...flags });
      else if (ephemeral && interaction.ephemeral !== true)
        await this.#replacePublicReply(interaction, message, logger);
      else await interaction.editReply(message);
      return true;
    } catch (error) {
      logger.error({ err: error }, 'failed to respond to interaction');
      return false;
    }
  }

  async #restartSession(
    interaction: ButtonInteraction,
    action: SessionAction,
    guildId: string,
    logger: Logger,
  ): Promise<void> {
    const session = this.#cards.endedSession(guildId, interaction.message.id);
    if (session === undefined) {
      await this.#respond(interaction, privately(STALE_CONTROL_MESSAGE), logger);
      return;
    }
    const voiceChannelId = voiceChannelOf(interaction);
    if (voiceChannelId === undefined) {
      await this.#respond(interaction, privately(NOT_IN_VOICE_CHANNEL_MESSAGE), logger);
      return;
    }
    const origin = {
      channelId: interaction.channelId,
      guildId,
      userId: interaction.user.id,
      voiceChannelId,
    };
    const dependencies = { cards: this.#cards, playback: this.#playback };
    let reply: Reply;
    try {
      reply = await this.#executeInTurn(guildId, interaction.deferReply(), () =>
        restartSession(dependencies, origin, session, action),
      );
    } catch (error) {
      reply = this.#errorReply(error, logger);
    }
    await this.#respond(interaction, reply, logger);
  }

  async #runCommand<I extends CommandInteraction, Context>(
    interaction: I,
    command: NamedRunner<Context> | undefined,
    contextOf: (interaction: CommandInteraction<'cached'> & I) => Context,
  ): Promise<void> {
    const logger = this.#logger.child({
      command: interaction.commandName,
      guildId: interaction.guildId,
      interactionId: interaction.id,
    });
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
    const context = contextOf(interaction);
    const refusal = command.refuse?.(context);
    if (refusal !== undefined) {
      logger.info({ reason: refusal.content }, 'command refused');
      await this.#respond(interaction, refusal, logger);
      return;
    }
    const execute = (): Promise<Reply> | Reply => command.execute(context);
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

  async #sendCard(
    interaction: RepliableInteraction,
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

  /** Privately, since only the member who asked picks from them. */
  async #showSuggestions(
    interaction: ButtonInteraction,
    guildId: string,
    logger: Logger,
  ): Promise<void> {
    try {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    } catch (error) {
      logger.error({ err: error }, 'failed to respond to interaction');
      return;
    }
    let reply: Reply;
    try {
      const found = await this.#playback.suggest(
        guildId,
        voiceChannelOf(interaction),
        interaction.user.id,
      );
      reply = suggestionsReply(guildId, found);
    } catch (error) {
      if (error instanceof ExternalServiceError) {
        logger.warn({ err: error }, 'suggestions failed');
        reply = { content: SUGGESTIONS_FAILED_MESSAGE };
      } else {
        reply = this.#errorReply(error, logger);
      }
    }
    await this.#respond(interaction, reply, logger);
  }

  /** Shows the page in place, as the queue is now; anyone may turn it, as anyone may read it. */
  async #turnQueuePage(
    interaction: ButtonInteraction,
    { guildId, page }: QueuePageTarget,
    logger: Logger,
  ): Promise<void> {
    const reply = queueReply(this.#bot(), this.#playback, guildId, page);
    try {
      await interaction.update({ components: [], embeds: [], ...reply });
    } catch (error) {
      logger.error({ err: error }, 'failed to respond to interaction');
    }
  }

  /** Skips, going back and stops replace the card soon, so only other controls render it here. */
  async #updateCard(
    interaction: ButtonInteraction,
    guildId: string,
    control: Control,
    logger: Logger,
  ): Promise<void> {
    const payload =
      control.kind === 'previous' || control.kind === 'skip' || control.kind === 'stop'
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
    return 'That is not a YouTube video or playlist link. Check the link, or search by name';
  }
  if (error instanceof TrackNotFoundError) {
    return 'No YouTube video matches your search. Try other words, or paste a link';
  }
  if (error instanceof NoAudioFormatError) {
    return 'No suitable audio track was found for this video';
  }
  if (error instanceof EmptyPlaylistError) return 'That playlist has no videos I can play';
  if (error instanceof AlreadyPlayingError) {
    return 'Music is already playing. Use /play to add a song';
  }
  if (error instanceof NoSuggestionsError) {
    return 'YouTube Music has no new songs like the last one right now';
  }
  if (error instanceof TrackUnavailableError) {
    return `I cannot play that video: ${TRACK_FAILURE_REASONS[error.reason]}`;
  }
  if (error instanceof TrackResolutionError) {
    return 'Something went wrong while searching for your song. Please try again later';
  }
  if (error instanceof VoiceChannelUnusableError) return VOICE_CHANNEL_MESSAGES[error.problem];
  if (error instanceof NotInVoiceChannelError) return NOT_IN_VOICE_CHANNEL_MESSAGE;
  if (error instanceof VoiceConnectionError) {
    return 'I could not join your voice channel. Please try again later';
  }
  if (error instanceof NoPreviousTrackError) return 'There is no previous song to go back to';
  if (error instanceof NotListeningError) {
    return 'You need to be in my voice channel to do that';
  }
  if (error instanceof RateLimitedError) {
    const seconds = Math.ceil(error.retryAfterMs / 1000);
    return `You are adding songs too quickly. Please try again in ${seconds} ${seconds === 1 ? 'second' : 'seconds'}`;
  }
  if (error instanceof QueueFullError) {
    return `The queue is full (${error.limit} songs). Remove a song, or wait for one to finish`;
  }
  if (error instanceof QueuePositionError) {
    if (error.size === 0) return EMPTY_QUEUE_MESSAGE;
    return `There is no song at that position. The queue has ${error.size} ${error.size === 1 ? 'song' : 'songs'}`;
  }
  if (error instanceof PlaybackCancelledError) {
    return 'Playback was stopped before your song could be added';
  }
  if (error instanceof PlayerUnavailableError) {
    return 'Saturn is shutting down. Please try again later';
  }
  if (error instanceof RequestNotFoundError) return 'That song is no longer in the queue';
  if (error instanceof SeekPositionError) {
    return `That is past the end of the song, which lasts ${formatDuration(error.durationMs)}`;
  }
  if (error instanceof SeekUnavailableError) return 'A live stream cannot jump to a time';
  if (error instanceof NotRequesterError) {
    return 'Only the member who added this song can change it';
  }
  return undefined;
}

function boldTitle(track: Track): string {
  return `**${escapeMarkdown(track.title)}**`;
}

function commandOrigin(interaction: CommandInteraction<'cached'>): CommandOrigin {
  return {
    channelId: interaction.channelId,
    guildId: interaction.guildId,
    userId: interaction.user.id,
    voiceChannelId: interaction.member.voice.channelId ?? undefined,
  };
}

function messageText(message: Message): string {
  return [message, ...message.messageSnapshots.values()]
    .flatMap(({ content, embeds }) => [
      content,
      ...embeds.flatMap(({ description, url }) => [url, description]),
    ])
    .filter((text) => typeof text === 'string' && text.length > 0)
    .join('\n');
}

function pickedText(result: PlayResult): string {
  if (result.status !== 'queued') return `Playing ${boldTitle(result.track)}`;
  const added = `Added ${boldTitle(result.track)} to the queue at position ${result.position}`;
  return result.startsInMs === undefined ? added : `${added}\n${startText(result.startsInMs)}`;
}

function pickedValue(interaction: StringSelectMenuInteraction): string | undefined {
  const [picked] = interaction.values;
  return interaction.component.options.find(({ value }) => value === picked)?.value;
}

function suggestionsReply(guildId: string, found: Suggestions | undefined): Reply {
  if (found === undefined) return { content: IDLE_MESSAGE };
  const { suggestions, track } = found;
  if (suggestions.length === 0) return { content: NO_SUGGESTIONS_MESSAGE };
  return {
    components: suggestionRows(
      guildId,
      suggestions.map((suggestion) => alternativeOption(suggestion)),
    ),
    content: `Songs like ${boldTitle(track)} on YouTube Music:`,
  };
}

function swappedEmbed(result: SwapResult) {
  return result.status === 'queued'
    ? queuedEmbed(result.track, result.position, result.startsInMs)
    : nowPlayingEmbed(result.track);
}

function swappedText(result: SwapResult): string {
  const swapped = `Swapped for ${trackLink(result.track)}`;
  return result.status === 'queued' ? `${swapped} at position ${result.position}` : swapped;
}

function toControl(
  action: Exclude<PlayerAction, 'queue' | 'similar' | SessionAction>,
  current: NowPlaying | undefined,
): Control | undefined {
  if (action === 'autoplay') {
    return current === undefined ? undefined : { enabled: !current.autoplay, kind: 'autoplay' };
  }
  if (action !== 'loop') return { kind: action };
  return current === undefined ? undefined : { kind: 'loop', mode: nextLoopMode(current.loop) };
}

function voiceChannelOf(interaction: ComponentInteraction): string | undefined {
  return interaction.inCachedGuild()
    ? (interaction.member.voice.channelId ?? undefined)
    : undefined;
}
