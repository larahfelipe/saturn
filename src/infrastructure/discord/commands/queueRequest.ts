import type { ControlDependencies } from '../controls/Control.ts';
import { SWAP_PROMPT } from '../copy/messages.ts';
import type { Reply } from '../Reply.ts';
import { requestRows } from '../views/requestRows.ts';
import { alternativeOption } from '../views/selectOptions.ts';
import { nowPlayingEmbed, playlistEmbed, queuedEmbed } from '../views/trackEmbeds.ts';
import type { CommandOrigin } from './CommandHandler.ts';

export async function queueRequest(
  { cards, playback }: ControlDependencies,
  { channelId, guildId, userId, voiceChannelId }: CommandOrigin,
  query: string,
  next: boolean,
): Promise<Reply> {
  const result = await playback.play({ guildId, next, query, requestedBy: userId, voiceChannelId });
  if (channelId !== undefined) cards.useChannel(guildId, channelId);
  if (result.playlist !== undefined) {
    if (result.status === 'queued') {
      return { embeds: [playlistEmbed(result.track, result.playlist, result)] };
    }
    const card = cards.claim(guildId);
    return {
      ...(card !== undefined && { card }),
      embeds: [nowPlayingEmbed(result.track)],
      followUp: { embeds: [playlistEmbed(result.track, result.playlist)] },
    };
  }
  const { alternatives, requestId } = result;
  const options = alternatives.map((alternative) => alternativeOption(alternative));
  if (result.status === 'queued') {
    return {
      components: requestRows({ guildId, options, requestId, undo: true }),
      embeds: [queuedEmbed(result.track, result.position, result.startsInMs)],
    };
  }
  const card = cards.claim(guildId);
  const followUp: Reply = {
    components: requestRows({ guildId, options, requestId, undo: false }),
    content: SWAP_PROMPT,
    ephemeral: true,
  };
  return {
    ...(card !== undefined && { card }),
    embeds: [nowPlayingEmbed(result.track)],
    ...(options.length > 0 && { followUp }),
  };
}
