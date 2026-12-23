import { ButtonStyle, ComponentType, MessageFlags } from 'discord.js';
import type { APIButtonComponent } from 'discord.js';
import { describe, expect, it } from 'vitest';

import type { NowPlaying } from '../../../../src/application/music/GuildPlayer.ts';
import {
  endedCard,
  nextLoopMode,
  parsePlayerAction,
  playerCard,
} from '../../../../src/infrastructure/discord/playerCard.ts';
import type {
  CardPayload,
  PlayerCardView,
} from '../../../../src/infrastructure/discord/playerCard.ts';
import { makeTrack } from '../../../fixtures/tracks.ts';

const GUILD = '123456789012345678';
const NOW = Date.UTC(2026, 11, 11, 21, 37);
const TRACK = makeTrack({ durationMs: 213_000, id: 'aaaaaaaaaaa', title: 'Neon Harbor' });

interface Node {
  readonly accessory?: Node;
  readonly components?: readonly Node[];
  readonly content?: string;
  readonly type: ComponentType;
}

function buttons(payload: CardPayload): APIButtonComponent[] {
  return nodes(payload).filter(
    (node): node is APIButtonComponent & Node => node.type === ComponentType.Button,
  );
}

function labels(payload: CardPayload): string[] {
  return buttons(payload).map((button) => ('label' in button ? (button.label ?? '') : ''));
}

function longTrack(id: string) {
  return makeTrack({
    artist: { name: 'A'.repeat(100), url: undefined },
    id,
    title: 'T'.repeat(100),
  });
}

function nodes(payload: CardPayload): Node[] {
  const all: Node[] = [];
  const visit = (node: Node): void => {
    all.push(node);
    if (node.accessory !== undefined) visit(node.accessory);
    const children = node.components ?? [];
    for (const child of children) visit(child);
  };
  const roots = payload.components as readonly Node[];
  for (const node of roots) visit(node);
  return all;
}

function texts(payload: CardPayload): string[] {
  return nodes(payload)
    .map(({ content }) => content)
    .filter((content) => content !== undefined);
}

function view({
  current,
  ...overrides
}: Partial<Omit<PlayerCardView, 'current'>> & { readonly current?: Partial<NowPlaying> } = {}) {
  return {
    current: {
      autoplay: false,
      autoplayed: false,
      channelId: '223456789012345678',
      elapsedMs: 50_000,
      hasPrevious: false,
      loop: 'off',
      paused: false,
      track: TRACK,
      ...current,
    },
    guildId: GUILD,
    now: NOW,
    upcoming: [],
    ...overrides,
  } satisfies PlayerCardView;
}

describe(playerCard, () => {
  it('shows the playing track, its artist, the countdown and what plays next', () => {
    const next = makeTrack({ durationMs: 192_000, id: 'bbbbbbbbbbb', title: 'Glass Tides' });
    const later = makeTrack({ durationMs: 60_000, id: 'ccccccccccc' });

    const payload = playerCard(view({ upcoming: [next, later] }));

    expect(payload.flags).toBe(MessageFlags.IsComponentsV2);
    expect(payload.allowedMentions).toEqual({ parse: [] });
    expect(texts(payload)).toEqual([
      '-# ▶️ Now playing · <#223456789012345678>',
      `### [Neon Harbor](${TRACK.url})\n[Rick Astley](https://www.youtube.com/@RickAstleyYT) · 3:33`,
      `Ends <t:${Math.round((NOW + 163_000) / 1000)}:R>`,
      `**Up next** · [Glass Tides](${next.url}), Rick Astley · 3:12\n-# 1 more song · 4:12 queued`,
      '-# Requested by <@100000000000000001>',
    ]);
    expect(labels(payload)).toEqual([
      'Previous',
      'Pause',
      'Skip',
      'Stop',
      'Loop: Off',
      'Shuffle',
      'Autoplay: Off',
      'Queue',
      'Similar',
    ]);
    expect(
      buttons(payload).map((button) => ('custom_id' in button ? button.custom_id : '')),
    ).toEqual(
      ['previous', 'pause', 'skip', 'stop', 'loop', 'shuffle', 'autoplay', 'queue', 'similar'].map(
        (action) => `player:${action}:${GUILD}`,
      ),
    );
    expect(buttons(payload)[6]).toMatchObject({
      emoji: { name: '📻' },
      style: ButtonStyle.Secondary,
    });
    expect(payload.components[0]).toMatchObject({ accent_color: 0x1e_d7_60 });
    expect(nodes(payload).find(({ type }) => type === ComponentType.Thumbnail)).toMatchObject({
      media: { url: TRACK.artworkUrl },
    });
  });

  it('shows where a paused track stopped and offers to resume it', () => {
    const payload = playerCard(
      view({ current: { paused: true }, note: { kind: 'pause', userId: '300000000000000003' } }),
    );

    expect(texts(payload)).toContain('-# ⏸️ Paused · <#223456789012345678>');
    expect(texts(payload)).toContain('Paused at 0:50 of 3:33');
    expect(texts(payload)).toContain(
      '-# Requested by <@100000000000000001> · paused by <@300000000000000003>',
    );
    expect(labels(payload)[1]).toBe('Resume');
    expect(buttons(payload)[1]).toMatchObject({ style: ButtonStyle.Success });
    expect(payload.components[0]).toMatchObject({ accent_color: 0xff_b3_19 });
  });

  it('suggests adding songs to an empty queue and shows the loop mode', () => {
    const payload = playerCard(view({ current: { loop: 'track' } }));

    expect(texts(payload)).toContain(
      'Nothing queued · add songs with `/play`\n-# 🔂 Looping this song',
    );
    expect(labels(payload)).toContain('Loop: Song');
    expect(buttons(payload)[4]).toMatchObject({
      emoji: { name: '🔂' },
      style: ButtonStyle.Success,
    });
  });

  it('shows that autoplay is on, in its button and under what plays next', () => {
    const next = makeTrack({ durationMs: 192_000, id: 'bbbbbbbbbbb', title: 'Glass Tides' });

    const payload = playerCard(view({ current: { autoplay: true }, upcoming: [next] }));

    expect(texts(payload)).toContain(
      `**Up next** · [Glass Tides](${next.url}), Rick Astley · 3:12\n-# 3:12 queued · 📻 Autoplay on`,
    );
    expect(buttons(payload)[6]).toMatchObject({
      emoji: { name: '📻' },
      label: 'Autoplay: On',
      style: ButtonStyle.Success,
    });
  });

  it('says autoplay picks the next song when nothing is queued', () => {
    const payload = playerCard(view({ current: { autoplay: true, loop: 'track' } }));

    expect(texts(payload)).toContain(
      'Nothing queued · 📻 autoplay picks the next song\n-# 🔂 Looping this song',
    );
  });

  it('credits the member who turned autoplay on for its pick', () => {
    const payload = playerCard(
      view({
        current: { autoplay: true, autoplayed: true },
        note: { enabled: true, kind: 'autoplay', userId: '300000000000000003' },
      }),
    );

    expect(texts(payload).at(-1)).toBe(
      '-# Picked by autoplay, turned on by <@100000000000000001> · <@300000000000000003> turned autoplay on',
    );
  });

  it('says who turned autoplay off', () => {
    const payload = playerCard(
      view({ note: { enabled: false, kind: 'autoplay', userId: '300000000000000003' } }),
    );

    expect(texts(payload).at(-1)).toBe(
      '-# Requested by <@100000000000000001> · <@300000000000000003> turned autoplay off',
    );
  });

  it('offers to go back only once a song played before', () => {
    const [first] = buttons(playerCard(view()));
    const [again] = buttons(playerCard(view({ current: { hasPrevious: true } })));

    expect(first).toMatchObject({ disabled: true, emoji: { name: '⏮️' }, label: 'Previous' });
    expect(again).toMatchObject({ label: 'Previous' });
    expect(again).not.toHaveProperty('disabled');
  });

  it('says who went back a song', () => {
    const payload = playerCard(view({ note: { kind: 'previous', userId: '300000000000000003' } }));

    expect(texts(payload).at(-1)).toBe(
      '-# Requested by <@100000000000000001> · <@300000000000000003> went back a song',
    );
  });

  it('says who jumped to a time', () => {
    const payload = playerCard(
      view({ note: { kind: 'seek', positionMs: 83_500, userId: '300000000000000003' } }),
    );

    expect(texts(payload).at(-1)).toBe(
      '-# Requested by <@100000000000000001> · <@300000000000000003> jumped to 1:23',
    );
  });

  it('shows the chapter playing in a long video, paused or not', () => {
    const album = makeTrack({
      chapters: [
        { startMs: 0, title: 'Intro' },
        { startMs: 40_000, title: '*Harbor* Lights' },
        { startMs: 120_000, title: '' },
      ],
    });

    const playing = playerCard(view({ current: { elapsedMs: 50_000, track: album } }));
    const paused = playerCard(
      view({ current: { elapsedMs: 130_000, paused: true, track: album }, progress: true }),
    );

    expect(texts(playing)[2]).toBe(
      [
        String.raw`Chapter 2 of 3 · \*Harbor\* Lights`,
        `Ends <t:${Math.round((NOW + 163_000) / 1000)}:R>`,
      ].join('\n'),
    );
    expect(texts(paused)[2]).toBe(
      ['Chapter 3 of 3', 'Paused at 2:10 of 3:33', '━━━━━━━━━━━━●─────── 2:10 / 3:33'].join('\n'),
    );
  });

  it('shows how long a live stream has played instead of when it ends', () => {
    const live = makeTrack({ artist: undefined, durationMs: 0 });

    const payload = playerCard(view({ current: { elapsedMs: 120_000, track: live } }));

    expect(texts(payload)).toContain(`### [${live.title}](${live.url})\n🔴 Live`);
    expect(texts(payload)).toContain(`🔴 Live · started <t:${(NOW - 120_000) / 1000}:R>`);
  });

  it('lists the details without a section when the track has no artwork', () => {
    const payload = playerCard(view({ current: { track: makeTrack({ artworkUrl: undefined }) } }));

    expect(nodes(payload).some(({ type }) => type === ComponentType.Section)).toBe(false);
    expect(texts(payload)[0]).toBe('-# ▶️ Now playing · <#223456789012345678>');
  });

  it('adds the progress bar on request', () => {
    const payload = playerCard(view({ progress: true }));

    expect(texts(payload)).toContain(
      `Ends <t:${Math.round((NOW + 163_000) / 1000)}:R>\n━━━━●─────────────── 0:50 / 3:33`,
    );
  });

  it('escapes markdown in titles and artists and shortens skipped titles', () => {
    const tricky = makeTrack({
      artist: { name: '*Sun* [Ra]', url: undefined },
      title: `**Bold** [link](https://evil.example) ${'x'.repeat(80)}`,
    });

    const payload = playerCard(
      view({
        current: { track: tricky },
        note: { kind: 'skip', track: tricky, userId: '300000000000000003' },
      }),
    );

    const [, title] = texts(payload);
    expect(title).toContain(String.raw`[\*\*Bold\*\* \[link\](https://evil.example)`);
    expect(title).toContain(String.raw`\*Sun\* [Ra]`);
    const note = texts(payload).at(-1) ?? '';
    expect(note).toMatch(/<@300000000000000003> skipped “\\\*\\\*Bold.*…”$/);
    expect(note.length).toBeLessThan(200);
  });

  it('shortens a skipped title without splitting an emoji', () => {
    const track = makeTrack({ title: `${'x'.repeat(58)}🎵 and more` });

    const payload = playerCard(
      view({ note: { kind: 'skip', track, userId: '300000000000000003' } }),
    );

    const note = texts(payload).at(-1) ?? '';
    expect(note).toContain(`skipped “${'x'.repeat(58)}…”`);
    expect(note.isWellFormed()).toBe(true);
  });

  it('stays within the component and text limits of Discord', () => {
    const upcoming = Array.from({ length: 100 }, (_, index) => longTrack(`id${index}`));

    const current = makeTrack({
      ...longTrack('current'),
      chapters: [
        { startMs: 0, title: 'C'.repeat(300) },
        { startMs: 100_000, title: 'D'.repeat(300) },
      ],
    });

    const payload = playerCard(
      view({
        current: { autoplay: true, autoplayed: true, loop: 'queue', track: current },
        note: { kind: 'skip', track: longTrack('skipped'), userId: '300000000000000003' },
        progress: true,
        upcoming,
      }),
    );

    expect(nodes(payload).length).toBeLessThanOrEqual(40);
    expect(texts(payload).join('').length).toBeLessThanOrEqual(4000);
  });
});

describe(endedCard, () => {
  it.each([
    ['finished', undefined, 'The queue finished.'],
    [
      'stopped',
      { kind: 'stop', userId: '300000000000000003' },
      'Stopped by <@300000000000000003>.',
    ],
    ['stopped', undefined, 'Playback was stopped.'],
    ['channel-empty', undefined, 'Everyone left <#223456789012345678>, so I left too.'],
    ['connection-lost', undefined, 'The voice connection was lost.'],
  ] as const)('explains playback that ended as %s', (reason, note, explanation) => {
    const payload = endedCard({
      channelId: '223456789012345678',
      guildId: GUILD,
      note,
      offers: false,
      reason,
      recap: undefined,
    });

    expect(texts(payload)).toEqual(['### ⏹️ Playback ended', explanation]);
    expect(buttons(payload)).toEqual([]);
    expect(payload.allowedMentions).toEqual({ parse: [] });
  });

  it('mentions the last skip when the queue finished after it', () => {
    const payload = endedCard({
      channelId: undefined,
      guildId: GUILD,
      note: { kind: 'skip', track: TRACK, userId: '300000000000000003' },
      offers: false,
      reason: 'finished',
      recap: undefined,
    });

    expect(texts(payload)[1]).toBe(
      'The queue finished.\n-# <@300000000000000003> skipped “Neon Harbor”',
    );
  });

  it.each([
    [{ durationMs: 20_000, requesters: 1, songs: 1 }, '-# 1 song · 1 minute · from 1 person'],
    [
      { durationMs: 3_120_000, requesters: 3, songs: 14 },
      '-# 14 songs · 52 minutes · from 3 people',
    ],
    [{ durationMs: 7_200_000, requesters: 2, songs: 30 }, '-# 30 songs · 2 hours · from 2 people'],
    [
      { durationMs: 3_900_000, requesters: 2, songs: 20 },
      '-# 20 songs · 1 hour 5 minutes · from 2 people',
    ],
  ])('sums up the session %#', (recap, line) => {
    const payload = endedCard({
      channelId: undefined,
      guildId: GUILD,
      offers: false,
      reason: 'finished',
      recap,
    });

    expect(texts(payload).at(-1)).toBe(line);
  });

  it('offers to play the session again, or songs like it', () => {
    const payload = endedCard({
      channelId: undefined,
      guildId: GUILD,
      offers: true,
      reason: 'finished',
      recap: { durationMs: 20_000, requesters: 1, songs: 1 },
    });

    expect(texts(payload).at(-1)).toBe('-# 1 song · 1 minute · from 1 person');
    expect(buttons(payload)).toEqual([
      {
        custom_id: `player:replay:${GUILD}`,
        emoji: { name: '🔄' },
        label: 'Play again',
        style: ButtonStyle.Primary,
        type: ComponentType.Button,
      },
      {
        custom_id: `player:radio:${GUILD}`,
        emoji: { name: '📻' },
        label: 'Keep the vibe',
        style: ButtonStyle.Secondary,
        type: ComponentType.Button,
      },
    ]);
  });
});

describe(parsePlayerAction, () => {
  it.each(['shuffle', 'previous', 'similar', 'autoplay', 'replay', 'radio'] as const)(
    'reads the %s action of a player button',
    (action) => {
      expect(parsePlayerAction(`player:${action}:${GUILD}`)).toEqual({ action, guildId: GUILD });
    },
  );

  it.each([
    ['pause', 'pause'],
    ['skip', 'skip'],
    ['stop', 'stop'],
    ['unpause', 'resume'],
  ] as const)('reads the %s button of replies sent before the card', (control, action) => {
    expect(parsePlayerAction(`${control}_${GUILD}`)).toEqual({ action, guildId: GUILD });
  });

  it.each([
    `player:dance:${GUILD}`,
    `volume_${GUILD}`,
    `resume_${GUILD}`,
    'stop',
    'pause_',
    `pause_${GUILD}_extra`,
    'pause_not-a-guild',
    `_${GUILD}`,
    'player:pause:42',
    `player:pause:${GUILD}:x`,
  ])('rejects %s', (customId) => {
    expect(parsePlayerAction(customId)).toBeUndefined();
  });
});

describe(nextLoopMode, () => {
  it('cycles from off to the queue, the song and back', () => {
    expect([nextLoopMode('off'), nextLoopMode('queue'), nextLoopMode('track')]).toEqual([
      'queue',
      'track',
      'off',
    ]);
  });
});
