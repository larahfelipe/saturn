import type { Logger } from '../../../application/ports/Logger.ts';
import type { CardPayload } from '../views/components.ts';
import { welcomeCard } from '../views/welcomeCard.ts';

export interface JoinedGuild {
  readonly guildId: string;
  /** Where Discord posts its own welcome messages, when the bot may post there. */
  readonly systemChannel: WelcomeChannel | undefined;
}

export interface WelcomeChannel {
  send(payload: CardPayload): Promise<unknown>;
}

export async function postWelcome(
  { guildId, systemChannel }: JoinedGuild,
  logger: Logger,
): Promise<void> {
  if (systemChannel === undefined) {
    logger.info({ guildId }, 'no channel for the welcome message');
    return;
  }
  try {
    await systemChannel.send(welcomeCard());
  } catch (error) {
    logger.warn({ err: error, guildId }, 'failed to post the welcome message');
  }
}
