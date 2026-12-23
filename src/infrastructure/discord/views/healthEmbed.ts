import type { APIEmbed, APIEmbedField } from 'discord.js';

import type { BotProfile } from '../BotProfile.ts';
import { plural } from '../format/text.ts';
import type { StatusChannel } from '../presenters/VoiceStatusPresenter.ts';
import { standardEmbed } from './standardEmbed.ts';

export interface HealthSource {
  readonly activePlayers: () => number;
  readonly heartbeatLatency: () => number;
  readonly opusPassthrough: boolean;
  readonly startedAt: Date;
  readonly statusChannel: (channelId: string) => Pick<StatusChannel, 'canShowStatus'> | undefined;
  readonly youtubeSignedIn: boolean;
}

export const HEALTH_INTRO = 'How Saturn is running';

/** The report `/health` sends; `voiceChannelId` is the member's channel, which a play would join. */
export function healthEmbed(
  bot: BotProfile,
  health: HealthSource,
  voiceChannelId: string | undefined,
  now = new Date(),
): APIEmbed {
  const fields: APIEmbedField[] = [
    { inline: true, name: 'Heartbeat latency', value: latencyText(health.heartbeatLatency()) },
    {
      inline: true,
      name: 'Started',
      value: `<t:${Math.floor(health.startedAt.getTime() / 1000)}:R>`,
    },
    { inline: true, name: 'Playing in', value: serverCount(health.activePlayers()) },
    { inline: true, name: 'YouTube sign-in', value: onOff(health.youtubeSignedIn) },
    { inline: true, name: 'Opus passthrough', value: onOff(health.opusPassthrough) },
  ];
  const channel = voiceChannelId === undefined ? undefined : health.statusChannel(voiceChannelId);
  if (voiceChannelId !== undefined && channel !== undefined) {
    fields.push({
      name: 'Song in the channel status',
      value: channel.canShowStatus
        ? `Shown in <#${voiceChannelId}>`
        : `Not shown in <#${voiceChannelId}>. Saturn needs the Set Voice Channel Status and Manage Channels permissions there`,
    });
  }
  return { ...standardEmbed(bot, HEALTH_INTRO, now), fields };
}

function latencyText(latencyMs: number): string {
  return latencyMs < 0 ? 'Not measured yet. Please try again in a minute' : `${latencyMs}ms`;
}

function onOff(on: boolean): string {
  return on ? 'On' : 'Off';
}

function serverCount(count: number): string {
  if (count === 0) return 'No servers';
  return plural(count, 'server');
}
