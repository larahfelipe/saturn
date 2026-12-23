import type { Control, ControlContext, ControlDependencies } from './Control.ts';

/** Applies a control for a member and credits them on the player card. */
export function runControl(
  { cards, playback }: ControlDependencies,
  control: Control,
  { guildId, userId, voiceChannelId }: ControlContext,
): boolean {
  switch (control.kind) {
    case 'autoplay': {
      return cards.attribute(guildId, { ...control, userId }, () =>
        playback.autoplay(guildId, voiceChannelId, control.enabled, userId),
      );
    }
    case 'loop': {
      return cards.attribute(guildId, { ...control, userId }, () =>
        playback.loop(guildId, voiceChannelId, control.mode),
      );
    }
    case 'pause': {
      return cards.attribute(guildId, { kind: 'pause', userId }, () =>
        playback.pause(guildId, voiceChannelId),
      );
    }
    case 'previous': {
      return cards.attribute(guildId, { kind: 'previous', userId }, () =>
        playback.previous(guildId, voiceChannelId),
      );
    }
    case 'resume': {
      return cards.attribute(guildId, { kind: 'resume', userId }, () =>
        playback.resume(guildId, voiceChannelId),
      );
    }
    case 'seek': {
      return cards.attribute(guildId, { ...control, userId }, () =>
        playback.seek(guildId, voiceChannelId, control.positionMs),
      );
    }
    case 'shuffle': {
      return cards.attribute(
        guildId,
        { kind: 'shuffle', userId },
        () => playback.shuffle(guildId, voiceChannelId) > 0,
      );
    }
    case 'skip': {
      const skip = (): boolean => playback.skip(guildId, voiceChannelId);
      const track = playback.nowPlaying(guildId)?.track;
      return track === undefined
        ? skip()
        : cards.attribute(guildId, { kind: 'skip', track, userId }, skip);
    }
    case 'stop': {
      return cards.attribute(guildId, { kind: 'stop', userId }, () =>
        playback.stop(guildId, voiceChannelId),
      );
    }
  }
}
