import { describe, expect, it } from 'vitest';

import { healthCard } from '../../../../../src/infrastructure/discord/views/healthCard.ts';
import type { HealthSource } from '../../../../../src/infrastructure/discord/views/healthCard.ts';
import { texts } from '../../../../fixtures/cards.ts';
import { HEALTH, VOICE_CHANNEL_ID } from '../../../../fixtures/interactions.ts';

const STATUS_LINE = '**Song in the channel status**';

function lines(health: Partial<HealthSource> = {}, voiceChannelId?: string): string[] {
  return texts(healthCard({ ...HEALTH, ...health }, voiceChannelId))[1]?.split('\n') ?? [];
}

describe(healthCard, () => {
  it('reports the connection, uptime, players and playback settings', () => {
    expect(texts(healthCard(HEALTH, undefined))).toEqual([
      '### How Saturn is running',
      [
        '**Heartbeat latency** · 37ms',
        '**Started** · <t:1796126400:R>',
        '**Playing in** · 2 servers',
        '**YouTube sign-in** · Off',
        '**Opus passthrough** · On',
      ].join('\n'),
    ]);
  });

  it('says the heartbeat latency is not measured before the first heartbeat', () => {
    expect(lines({ heartbeatLatency: () => -1 })).toContain(
      '**Heartbeat latency** · Not measured yet. Please try again in a minute',
    );
  });

  it.each([
    [0, 'No servers'],
    [1, '1 server'],
    [12, '12 servers'],
  ])('counts %i active players', (count, text) => {
    expect(lines({ activePlayers: () => count })).toContain(`**Playing in** · ${text}`);
  });

  it('says when YouTube sign-in is on and Opus passthrough is off', () => {
    const health = { opusPassthrough: false, youtubeSignedIn: true };

    expect(lines(health)).toContain('**YouTube sign-in** · On');
    expect(lines(health)).toContain('**Opus passthrough** · Off');
  });

  it("says the song is shown in the member's voice channel status", () => {
    expect(lines({ statusChannel: () => ({ canShowStatus: true }) }, VOICE_CHANNEL_ID)).toContain(
      `${STATUS_LINE} · Shown in <#${VOICE_CHANNEL_ID}>`,
    );
  });

  it('names the permissions the voice channel status is missing', () => {
    expect(lines({ statusChannel: () => ({ canShowStatus: false }) }, VOICE_CHANNEL_ID)).toContain(
      `${STATUS_LINE} · Not shown in <#${VOICE_CHANNEL_ID}>. Saturn needs the Set Voice Channel Status and Manage Channels permissions there`,
    );
  });

  it('leaves the status out for a member in no voice channel, or in one without a status', () => {
    const shown = { statusChannel: () => ({ canShowStatus: true }) };

    expect(lines(shown).join('\n')).not.toContain(STATUS_LINE);
    expect(lines({}, VOICE_CHANNEL_ID).join('\n')).not.toContain(STATUS_LINE);
  });
});
