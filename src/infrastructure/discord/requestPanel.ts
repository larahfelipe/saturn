import { ButtonStyle, ComponentType } from 'discord.js';
import type {
  APIActionRowComponent,
  APIButtonComponent,
  APISelectMenuOption,
  APIStringSelectComponent,
} from 'discord.js';

import type { TrackAlternative } from '../../application/ports/TrackResolver.ts';
import type { Track } from '../../domain/music/Track.ts';
import { requestCustomId } from './customIds/requestCustomId.ts';
import { truncate } from './format/text.ts';
import { formatDuration } from './format/time.ts';

/** What the member who asked for a song can do with it from the reply. */
export interface RequestPanel {
  readonly guildId: string;
  /** The videos to offer instead. */
  readonly options: readonly APISelectMenuOption[];
  readonly requestId: string;
  readonly undo: boolean;
}

export type RequestRow =
  APIActionRowComponent<APIButtonComponent> | APIActionRowComponent<APIStringSelectComponent>;

/** Discord allows up to 25 options of at most 100 characters each. */
const MAX_OPTIONS = 25;
const MAX_OPTION_TEXT = 100;

export function alternativeOption(alternative: TrackAlternative): APISelectMenuOption {
  const { artist, durationMs, title, url } = alternative;
  return selectOption(title, url, artist, durationMs);
}

/** The “Wrong song?” picker, when there are videos to offer, and the Undo button. */
export function requestRows({ guildId, options, requestId, undo }: RequestPanel): RequestRow[] {
  const offered = options
    .filter(
      ({ value }, index) =>
        value.length <= MAX_OPTION_TEXT &&
        options.findIndex((option) => option.value === value) === index,
    )
    .slice(0, MAX_OPTIONS);
  const rows: RequestRow[] = [];
  if (offered.length > 0) {
    rows.push({
      components: [
        {
          custom_id: requestCustomId('swap', guildId, requestId),
          options: offered,
          placeholder: 'Wrong song? Pick another result',
          type: ComponentType.StringSelect,
        },
      ],
      type: ComponentType.ActionRow,
    });
  }
  if (undo) {
    rows.push({
      components: [
        {
          custom_id: requestCustomId('undo', guildId, requestId),
          emoji: { name: '↩️' },
          label: 'Undo',
          style: ButtonStyle.Secondary,
          type: ComponentType.Button,
        },
      ],
      type: ComponentType.ActionRow,
    });
  }
  return rows;
}

export function trackOption(track: Track): APISelectMenuOption {
  return selectOption(track.title, track.url, track.artist?.name, track.durationMs);
}

function selectOption(
  title: string,
  url: string,
  artist: string | undefined,
  durationMs: number,
): APISelectMenuOption {
  const length = durationMs > 0 ? formatDuration(durationMs) : 'Live';
  return {
    description: truncate(artist === undefined ? length : `${artist} · ${length}`, MAX_OPTION_TEXT),
    label: truncate(title, MAX_OPTION_TEXT),
    value: url,
  };
}
