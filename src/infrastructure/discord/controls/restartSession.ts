import type { Track } from '../../../domain/music/Track.ts';
import type { CommandOrigin } from '../commands/CommandHandler.ts';
import type { SessionAction } from '../customIds/playerCustomId.ts';
import type { EndedSession } from '../presenters/PlayerCardPresenter.ts';
import type { Reply } from '../Reply.ts';
import { nowPlayingEmbed } from '../views/nowPlayingEmbeds.ts';
import type { ControlDependencies } from './Control.ts';

export async function restartSession(
  { cards, playback }: ControlDependencies,
  { channelId, guildId, userId, voiceChannelId }: CommandOrigin,
  { last, played }: EndedSession,
  action: SessionAction,
): Promise<Reply> {
  let track: Track;
  if (action === 'replay') {
    ({ track } = await playback.replay({
      guildId,
      requestedBy: userId,
      tracks: played,
      voiceChannelId,
    }));
  } else {
    track = await playback.startRadio({
      guildId,
      played,
      requestedBy: userId,
      seed: last,
      voiceChannelId,
    });
  }
  if (channelId !== undefined) cards.useChannel(guildId, channelId);
  const card = cards.claim(guildId);
  return { ...(card !== undefined && { card }), embeds: [nowPlayingEmbed(track)] };
}
