import { describe, expect, it } from 'vitest';

import {
  HEALTH_INTRO,
  healthEmbed,
} from '../../../../../src/infrastructure/discord/views/healthEmbed.ts';
import type { HealthSource } from '../../../../../src/infrastructure/discord/views/healthEmbed.ts';
import { standardEmbed } from '../../../../../src/infrastructure/discord/views/standardEmbed.ts';
import { HEALTH, VOICE_CHANNEL_ID } from '../../../../fixtures/interactions.ts';

const BOT = { avatarUrl: undefined, username: 'Saturn' };
const NOW = new Date('2026-12-02T12:00:00Z');
const STATUS_FIELD = 'Song in the channel status';

function fields(health: Partial<HealthSource> = {}, voiceChannelId?: string) {
  return healthEmbed(BOT, { ...HEALTH, ...health }, voiceChannelId, NOW).fields;
}

function value(name: string, health: Partial<HealthSource> = {}): string | undefined {
  return fields(health)?.find((field) => field.name === name)?.value;
}

describe(healthEmbed, () => {
  it('reports the connection, uptime, players and playback settings side by side', () => {
    expect(healthEmbed(BOT, HEALTH, undefined, NOW)).toEqual({
      ...standardEmbed(BOT, HEALTH_INTRO, NOW),
      fields: [
        { inline: true, name: 'Heartbeat latency', value: '37ms' },
        { inline: true, name: 'Started', value: '<t:1796126400:R>' },
        { inline: true, name: 'Playing in', value: '2 servers' },
        { inline: true, name: 'YouTube sign-in', value: 'Off' },
        { inline: true, name: 'Opus passthrough', value: 'On' },
      ],
    });
  });

  it('says the heartbeat latency is not measured before the first heartbeat', () => {
    expect(value('Heartbeat latency', { heartbeatLatency: () => -1 })).toBe(
      'Not measured yet. Please try again in a minute',
    );
  });

  it.each([
    [0, 'No servers'],
    [1, '1 server'],
    [12, '12 servers'],
  ])('counts %i active players', (count, text) => {
    expect(value('Playing in', { activePlayers: () => count })).toBe(text);
  });

  it('says when YouTube sign-in is on and Opus passthrough is off', () => {
    const health = { opusPassthrough: false, youtubeSignedIn: true };

    expect(value('YouTube sign-in', health)).toBe('On');
    expect(value('Opus passthrough', health)).toBe('Off');
  });

  it("says the song is shown in the member's voice channel status", () => {
    expect(
      fields({ statusChannel: () => ({ canShowStatus: true }) }, VOICE_CHANNEL_ID),
    ).toContainEqual({ name: STATUS_FIELD, value: `Shown in <#${VOICE_CHANNEL_ID}>` });
  });

  it('names the permissions the voice channel status is missing', () => {
    expect(
      fields({ statusChannel: () => ({ canShowStatus: false }) }, VOICE_CHANNEL_ID),
    ).toContainEqual({
      name: STATUS_FIELD,
      value: `Not shown in <#${VOICE_CHANNEL_ID}>. Saturn needs the Set Voice Channel Status and Manage Channels permissions there`,
    });
  });

  it('leaves the status out for a member in no voice channel, or in one without a status', () => {
    const shown = { statusChannel: () => ({ canShowStatus: true }) };

    expect(fields(shown)?.map(({ name }) => name)).not.toContain(STATUS_FIELD);
    expect(fields({}, VOICE_CHANNEL_ID)?.map(({ name }) => name)).not.toContain(STATUS_FIELD);
  });
});
