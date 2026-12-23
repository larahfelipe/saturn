import type { ButtonInteraction } from 'discord.js';

import { UserInputError } from '../../../application/errors.ts';
import type { NowPlaying } from '../../../application/music/GuildPlayer.ts';
import type { Logger } from '../../../application/ports/Logger.ts';
import { nextLoopMode } from '../../../domain/music/LoopMode.ts';
import type { Control } from '../controls/Control.ts';
import { runControl } from '../controls/runControl.ts';
import { controlMessage, redundantMessage, unchangedMessage } from '../copy/controlMessages.ts';
import { userErrorMessage } from '../copy/errorMessages.ts';
import { CONTROL_FAILED_MESSAGE, IDLE_MESSAGE } from '../copy/messages.ts';
import type { PlayerAction, SessionAction } from '../customIds/playerCustomId.ts';
import { privately } from '../Reply.ts';
import { voiceChannelOf } from './interactionData.ts';
import type { InteractionDependencies } from './InteractionDependencies.ts';
import { respond } from './respond.ts';

export type ControlAction = Exclude<PlayerAction, 'queue' | 'similar' | SessionAction>;

/**
 * A press on the live player card updates it in place; a press on any other
 * message, such as a reply sent before the card existed, gets a private
 * confirmation. Only failures are reported privately on the card.
 */
export async function pressPlayerControl(
  interaction: ButtonInteraction,
  action: ControlAction,
  guildId: string,
  { cards, playback }: Pick<InteractionDependencies, 'cards' | 'playback'>,
  logger: Logger,
): Promise<void> {
  const before = playback.nowPlaying(guildId);
  const control = toControl(action, before);
  if (control === undefined) {
    await respond(interaction, privately(IDLE_MESSAGE), logger);
    return;
  }
  const live = cards.isLive(guildId, interaction.message.id);
  let changed: boolean;
  try {
    changed = runControl({ cards, playback }, control, {
      guildId,
      userId: interaction.user.id,
      voiceChannelId: voiceChannelOf(interaction),
    });
  } catch (error) {
    if (!(error instanceof UserInputError)) throw error;
    logger.info({ control: action, err: error }, 'command rejected');
    const message = userErrorMessage(error) ?? CONTROL_FAILED_MESSAGE;
    await respond(interaction, privately(message), logger);
    return;
  }
  if (!changed) {
    const message = unchangedMessage(control, playback.nowPlaying(guildId));
    await respond(interaction, privately(message), logger);
  } else if (live) {
    await updateCard(interaction, guildId, control, cards, logger);
  } else {
    const message = redundantMessage(control, before) ?? controlMessage(control);
    await respond(interaction, privately(message), logger);
  }
}

function toControl(action: ControlAction, current: NowPlaying | undefined): Control | undefined {
  if (action === 'autoplay') {
    return current === undefined ? undefined : { enabled: !current.autoplay, kind: 'autoplay' };
  }
  if (action !== 'loop') return { kind: action };
  return current === undefined ? undefined : { kind: 'loop', mode: nextLoopMode(current.loop) };
}

/** Skips, going back and stops replace the card soon, so only other controls render it here. */
async function updateCard(
  interaction: ButtonInteraction,
  guildId: string,
  control: Control,
  cards: InteractionDependencies['cards'],
  logger: Logger,
): Promise<void> {
  const payload =
    control.kind === 'previous' || control.kind === 'skip' || control.kind === 'stop'
      ? undefined
      : cards.respond(guildId, interaction.message.id);
  try {
    await (payload === undefined ? interaction.deferUpdate() : interaction.update(payload));
  } catch (error) {
    if (payload !== undefined) cards.refresh(guildId);
    logger.error({ err: error }, 'failed to respond to interaction');
  }
}
