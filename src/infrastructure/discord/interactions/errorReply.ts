import { ExternalServiceError, UserInputError } from '../../../application/errors.ts';
import type { Logger } from '../../../application/ports/Logger.ts';
import { userErrorMessage } from '../copy/errorMessages.ts';
import { UNEXPECTED_ERROR_MESSAGE } from '../copy/messages.ts';
import { privately } from '../Reply.ts';
import type { Reply } from '../Reply.ts';

export function errorReply(error: unknown, logger: Logger): Reply {
  const message = userErrorMessage(error);
  if (message === undefined) logger.error({ err: error }, 'command failed');
  else if (error instanceof UserInputError) logger.info({ err: error }, 'command rejected');
  else if (error instanceof ExternalServiceError) logger.warn({ err: error }, 'command failed');
  else logger.info({ err: error }, 'command cancelled');
  return privately(message ?? UNEXPECTED_ERROR_MESSAGE);
}
