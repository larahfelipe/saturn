import type { PlaybackService } from '../../../application/music/PlaybackService.ts';
import type { LoopMode } from '../../../domain/music/LoopMode.ts';
import type { PlayerCardPresenter } from '../presenters/PlayerCardPresenter.ts';

/** A playback change a member can make with a command or a player card button. */
export type Control =
  | { readonly enabled: boolean; readonly kind: 'autoplay' }
  | { readonly kind: 'loop'; readonly mode: LoopMode }
  | { readonly kind: 'pause' | 'previous' | 'resume' | 'shuffle' | 'skip' | 'stop' }
  | { readonly kind: 'seek'; readonly positionMs: number };

export interface ControlContext {
  readonly guildId: string;
  readonly userId: string;
  readonly voiceChannelId: string | undefined;
}

export interface ControlDependencies {
  readonly cards: PlayerCardPresenter;
  readonly playback: PlaybackService;
}
