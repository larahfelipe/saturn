import { describe, expect, it } from 'vitest';

import type { PlaybackObserver } from '../../../../src/application/ports/PlaybackObserver.ts';
import { Metrics } from '../../../../src/infrastructure/metrics/Metrics.ts';
import { makeTrack } from '../../../fixtures/tracks.ts';

function sample(text: string, series: string): number | undefined {
  const line = text.split('\n').find((candidate) => candidate.startsWith(`${series} `));
  return line === undefined ? undefined : Number(line.slice(series.length + 1));
}

describe(Metrics, () => {
  it('exports every command counter at zero before its first use', async () => {
    const metrics = new Metrics({ activePlayers: () => 0, commands: ['play', 'stop'] });

    const text = await metrics.render();

    expect(text).toContain(
      '# HELP saturn_commands_processed_total The total number of commands processed by the bot',
    );
    expect(text).toContain('# TYPE saturn_commands_processed_total counter');
    expect(sample(text, 'saturn_commands_processed_total{command="play"}')).toBe(0);
    expect(sample(text, 'saturn_commands_processed_total{command="stop"}')).toBe(0);
  });

  it('counts commands by name', async () => {
    const metrics = new Metrics({ activePlayers: () => 0, commands: ['play', 'stop'] });

    metrics.recordCommand('play');
    metrics.recordCommand('play');
    metrics.recordCommand('help');

    const text = await metrics.render();
    expect(sample(text, 'saturn_commands_processed_total{command="play"}')).toBe(2);
    expect(sample(text, 'saturn_commands_processed_total{command="stop"}')).toBe(0);
    expect(sample(text, 'saturn_commands_processed_total{command="help"}')).toBe(1);
  });

  it('reads the active players at scrape time', async () => {
    let active = 3;
    const metrics = new Metrics({ activePlayers: () => active, commands: [] });

    const first = await metrics.render();
    active = 1;
    const second = await metrics.render();

    expect(first).toContain(
      '# HELP saturn_active_players The number of active guild players running',
    );
    expect(first).toContain('# TYPE saturn_active_players gauge');
    expect(sample(first, 'saturn_active_players')).toBe(3);
    expect(sample(second, 'saturn_active_players')).toBe(1);
  });

  it('never exports a negative player count', async () => {
    const metrics = new Metrics({ activePlayers: () => -1, commands: [] });

    expect(sample(await metrics.render(), 'saturn_active_players')).toBe(0);
  });

  it('includes runtime and process metrics', async () => {
    const metrics = new Metrics({ activePlayers: () => 0, commands: [] });

    const text = await metrics.render();

    expect(text).toContain('process_cpu_user_seconds_total');
    expect(text).toContain('nodejs_eventloop_lag_seconds');
    expect(metrics.contentType).toMatch(/^text\/plain; version=0\.0\.4/);
  });

  it('counts tracks started, failed and sessions ended', async () => {
    const metrics = new Metrics({ activePlayers: () => 0, commands: [] });
    const observer: PlaybackObserver = metrics;
    const track = makeTrack();

    const before = await metrics.render();
    observer.trackStarted('guild-1', track);
    observer.trackStarted('guild-2', track);
    observer.trackFailed('guild-1', track, 'private');
    observer.trackFailed('guild-1', track, 'private');
    observer.trackFailed('guild-2', track, 'playback');
    observer.playbackChanged('guild-1');
    observer.playbackEnded('guild-1', 'finished');
    observer.playbackEnded('guild-2', 'connection-lost');

    const text = await metrics.render();
    expect(sample(before, 'saturn_tracks_started_total')).toBe(0);
    expect(sample(text, 'saturn_tracks_started_total')).toBe(2);
    expect(sample(text, 'saturn_track_failures_total{failure="private"}')).toBe(2);
    expect(sample(text, 'saturn_track_failures_total{failure="playback"}')).toBe(1);
    expect(sample(text, 'saturn_playback_sessions_ended_total{reason="finished"}')).toBe(1);
    expect(sample(text, 'saturn_playback_sessions_ended_total{reason="connection-lost"}')).toBe(1);
  });

  it('counts and times YouTube requests by operation and outcome', async () => {
    const metrics = new Metrics({ activePlayers: () => 0, commands: [] });

    metrics.youtubeRequest('info', 'ok', 300);
    metrics.youtubeRequest('info', 'bot_check', 1200);
    metrics.youtubeRequest('search', 'ok', 80);

    const text = await metrics.render();
    expect(sample(text, 'saturn_youtube_requests_total{operation="info",outcome="ok"}')).toBe(1);
    expect(
      sample(text, 'saturn_youtube_requests_total{operation="info",outcome="bot_check"}'),
    ).toBe(1);
    expect(sample(text, 'saturn_youtube_request_duration_seconds_count{operation="info"}')).toBe(2);
    expect(sample(text, 'saturn_youtube_request_duration_seconds_sum{operation="info"}')).toBe(1.5);
    expect(
      sample(text, 'saturn_youtube_request_duration_seconds_bucket{le="0.1",operation="search"}'),
    ).toBe(1);
  });

  it('counts voice joins and rejoins, timing ready joins and audio starts', async () => {
    const metrics = new Metrics({ activePlayers: () => 0, commands: [] });

    metrics.voiceJoined(true, 400);
    metrics.voiceJoined(false, 15_000);
    metrics.voiceRejoining();
    metrics.audioStarted(50, true);
    metrics.audioStarted(1500, false);

    const text = await metrics.render();
    expect(sample(text, 'saturn_voice_joins_total{outcome="ready"}')).toBe(1);
    expect(sample(text, 'saturn_voice_joins_total{outcome="failed"}')).toBe(1);
    expect(sample(text, 'saturn_voice_join_duration_seconds_count')).toBe(1);
    expect(sample(text, 'saturn_voice_join_duration_seconds_sum')).toBe(0.4);
    expect(sample(text, 'saturn_voice_rejoins_total')).toBe(1);
    expect(sample(text, 'saturn_audio_start_duration_seconds_sum{preloaded="true"}')).toBe(0.05);
    expect(sample(text, 'saturn_audio_start_duration_seconds_sum{preloaded="false"}')).toBe(1.5);
  });

  it('reads the gateway at scrape time, with no latency before the first heartbeat', async () => {
    const gateway = { guildCount: 0, heartbeatLatency: -1 };
    const metrics = new Metrics({ activePlayers: () => 0, commands: [], gateway });

    const connecting = await metrics.render();
    gateway.guildCount = 12;
    gateway.heartbeatLatency = 45;
    metrics.gatewayReconnecting();
    const connected = await metrics.render();

    expect(sample(connecting, 'saturn_discord_guilds')).toBe(0);
    expect(sample(connecting, 'saturn_discord_gateway_latency_seconds')).toBeNaN();
    expect(sample(connected, 'saturn_discord_guilds')).toBe(12);
    expect(sample(connected, 'saturn_discord_gateway_latency_seconds')).toBe(0.045);
    expect(sample(connected, 'saturn_discord_gateway_reconnects_total')).toBe(1);
  });

  it('leaves out the gateway gauges without a gateway', async () => {
    const text = await new Metrics({ activePlayers: () => 0, commands: [] }).render();

    expect(text).not.toContain('saturn_discord_guilds');
    expect(text).not.toContain('saturn_discord_gateway_latency_seconds');
  });

  it('keeps instances independent', async () => {
    const first = new Metrics({ activePlayers: () => 0, commands: [] });
    const second = new Metrics({ activePlayers: () => 0, commands: [] });

    first.recordCommand('ping');

    expect(
      sample(await second.render(), 'saturn_commands_processed_total{command="ping"}'),
    ).toBeUndefined();
  });
});
