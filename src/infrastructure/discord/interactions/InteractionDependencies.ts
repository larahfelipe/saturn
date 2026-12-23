import type { PlaybackService } from '../../../application/music/PlaybackService.ts';
import type { BotProfile } from '../BotProfile.ts';
import type { PlayerCardPresenter } from '../presenters/PlayerCardPresenter.ts';
import type { CommandMetrics } from './CommandMetrics.ts';
import type { GuildTurns } from './GuildTurns.ts';

export interface InteractionDependencies {
  readonly bot: () => BotProfile;
  readonly cards: PlayerCardPresenter;
  readonly metrics: CommandMetrics;
  readonly playback: PlaybackService;
  readonly turns: GuildTurns;
}
