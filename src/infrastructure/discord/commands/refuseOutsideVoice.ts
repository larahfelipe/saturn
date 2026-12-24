import { NOT_IN_VOICE_CHANNEL_MESSAGE } from '../copy/messages.ts';
import { privately } from '../Reply.ts';
import type { Reply } from '../Reply.ts';
import type { CommandOrigin } from './CommandHandler.ts';

export function refuseOutsideVoice({ voiceChannelId }: CommandOrigin): Reply | undefined {
  return voiceChannelId === undefined ? privately(NOT_IN_VOICE_CHANNEL_MESSAGE) : undefined;
}
