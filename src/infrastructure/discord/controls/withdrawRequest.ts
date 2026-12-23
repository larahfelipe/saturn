import type { Withdrawal } from '../../../application/music/GuildPlayer.ts';
import type { ControlContext, ControlDependencies } from './Control.ts';

/** Withdraws a request for its requester, credited on the player card when it was playing. */
export function withdrawRequest(
  { cards, playback }: ControlDependencies,
  requestId: string,
  { guildId, userId, voiceChannelId }: ControlContext,
): Withdrawal {
  const withdraw = (): Withdrawal => playback.withdraw(guildId, voiceChannelId, requestId, userId);
  const track = playback.nowPlaying(guildId)?.track;
  if (track === undefined) return withdraw();
  return cards.attribute(
    guildId,
    { kind: 'skip', track, userId },
    withdraw,
    ({ playing }) => playing,
  );
}
