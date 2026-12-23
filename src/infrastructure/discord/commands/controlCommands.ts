import { isLoopMode } from '../../../domain/music/LoopMode.ts';
import type { Control, ControlDependencies } from '../controls/Control.ts';
import { runControl } from '../controls/runControl.ts';
import { controlMessage, redundantMessage, unchangedMessage } from '../copy/controlMessages.ts';
import { POSITION_HINT } from '../copy/messages.ts';
import { parsePosition } from '../format/time.ts';
import { privately } from '../Reply.ts';
import { chapterChoices } from './autocompleteChoices.ts';
import { chaptersMatching } from './chaptersMatching.ts';
import type { CommandHandler, CommandHandlers } from './CommandHandler.ts';
import { missingOption } from './missingOption.ts';

/** The commands that make a playback change, as the player card buttons do. */
export function controlCommands(
  dependencies: ControlDependencies,
): Pick<
  CommandHandlers,
  | 'autoplay'
  | 'loop'
  | 'pause'
  | 'previous'
  | 'resume'
  | 'seek'
  | 'shuffle'
  | 'skip'
  | 'stop'
  | 'unpause'
> {
  const { playback } = dependencies;

  const control = (value: Control): CommandHandler => ({
    execute: ({ guildId, userId, voiceChannelId }) => {
      const before = playback.nowPlaying(guildId);
      if (!runControl(dependencies, value, { guildId, userId, voiceChannelId })) {
        return privately(unchangedMessage(value, playback.nowPlaying(guildId)));
      }
      const redundant = redundantMessage(value, before);
      return redundant === undefined ? { content: controlMessage(value) } : privately(redundant);
    },
  });

  return {
    autoplay: {
      execute: (context) => {
        const mode = context.option('mode');
        if (mode !== 'on' && mode !== 'off') return missingOption('autoplay mode');
        return control({ enabled: mode === 'on', kind: 'autoplay' }).execute(context);
      },
    },
    loop: {
      execute: (context) => {
        const mode = context.option('mode');
        if (mode === undefined || !isLoopMode(mode)) return missingOption('loop mode');
        return control({ kind: 'loop', mode }).execute(context);
      },
    },
    pause: control({ kind: 'pause' }),
    previous: control({ kind: 'previous' }),
    resume: control({ kind: 'resume' }),
    seek: {
      autocomplete: ({ guildId, option }) =>
        chapterChoices(playback.nowPlaying(guildId)?.track.chapters ?? [], option.value),
      execute: (context) => {
        const text = context.option('position');
        if (text === undefined) return missingOption('position');
        const chapters = playback.nowPlaying(context.guildId)?.track.chapters ?? [];
        const positionMs = parsePosition(text) ?? chaptersMatching(chapters, text)[0]?.startMs;
        if (positionMs === undefined) return privately(POSITION_HINT);
        return control({ kind: 'seek', positionMs }).execute(context);
      },
    },
    shuffle: control({ kind: 'shuffle' }),
    skip: control({ kind: 'skip' }),
    stop: control({ kind: 'stop' }),
    unpause: control({ kind: 'resume' }),
  };
}
