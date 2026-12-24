import { plural } from '../format/text.ts';
import type { StatusChannel } from '../presenters/VoiceStatusPresenter.ts';
import { card, text } from './components.ts';
import type { CardPayload } from './components.ts';
import { COLORS } from './theme.ts';

export interface HealthSource {
  readonly activePlayers: () => number;
  readonly heartbeatLatency: () => number;
  readonly opusPassthrough: boolean;
  readonly startedAt: Date;
  readonly statusChannel: (channelId: string) => Pick<StatusChannel, 'canShowStatus'> | undefined;
  readonly youtubeSignedIn: boolean;
}

/** `voiceChannelId` is the member's channel, which a play would join. */
export function healthCard(health: HealthSource, voiceChannelId: string | undefined): CardPayload {
  const startedAt = Math.floor(health.startedAt.getTime() / 1000);
  const facts = [
    ['Heartbeat latency', latencyText(health.heartbeatLatency())],
    ['Started', `<t:${startedAt}:R>`],
    ['Playing in', serverCount(health.activePlayers())],
    ['YouTube sign-in', onOff(health.youtubeSignedIn)],
    ['Opus passthrough', onOff(health.opusPassthrough)],
  ];
  const channel = voiceChannelId === undefined ? undefined : health.statusChannel(voiceChannelId);
  if (channel !== undefined) {
    facts.push([
      'Song in the channel status',
      channel.canShowStatus
        ? `Shown in <#${voiceChannelId}>`
        : `Not shown in <#${voiceChannelId}>. Saturn needs the Set Voice Channel Status and Manage Channels permissions there`,
    ]);
  }
  return card(COLORS.standard, [
    text('### How Saturn is running'),
    text(facts.map(([name, value]) => `**${name}** · ${value}`).join('\n')),
  ]);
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
