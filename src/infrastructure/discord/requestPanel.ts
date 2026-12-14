import { ButtonStyle, ComponentType } from 'discord.js';
import type {
  APIActionRowComponent,
  APIButtonComponent,
  APISelectMenuOption,
  APIStringSelectComponent,
} from 'discord.js';

import type { TrackAlternative } from '../../application/ports/TrackResolver.ts';
import type { Track } from '../../domain/music/Track.ts';
import { formatDuration } from './replies.ts';

/** What the member who asked for a song can do with it from the reply. */
export type RequestAction = 'swap' | 'undo';

export interface RequestPanel {
  readonly guildId: string;
  /** The videos to offer instead. */
  readonly options: readonly APISelectMenuOption[];
  readonly requestId: string;
  readonly undo: boolean;
}

export type RequestRow =
  APIActionRowComponent<APIButtonComponent> | APIActionRowComponent<APIStringSelectComponent>;

export interface RequestTarget {
  readonly action: RequestAction;
  readonly guildId: string;
  readonly requestId: string;
}

export const SWAP_PROMPT = 'Not the song you wanted? Pick another result.';

const CUSTOM_ID_PATTERN =
  /^request:(swap|undo):(\d{17,20}):([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})$/u;
/** Discord allows up to 25 options of at most 100 characters each. */
const MAX_OPTIONS = 25;
const MAX_OPTION_TEXT = 100;

export function alternativeOption(alternative: TrackAlternative): APISelectMenuOption {
  const { artist, durationMs, title, url } = alternative;
  return selectOption(title, url, artist, durationMs);
}

export function parseRequestAction(customId: string): RequestTarget | undefined {
  const [, action, guildId, requestId] = CUSTOM_ID_PATTERN.exec(customId) ?? [];
  if (guildId === undefined || requestId === undefined) return undefined;
  if (action !== 'swap' && action !== 'undo') return undefined;
  return { action, guildId, requestId };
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

function requestCustomId(action: RequestAction, guildId: string, requestId: string): string {
  return `request:${action}:${guildId}:${requestId}`;
}

function selectOption(
  title: string,
  url: string,
  artist: string | undefined,
  durationMs: number,
): APISelectMenuOption {
  const length = durationMs > 0 ? formatDuration(durationMs) : 'Live';
  return {
    description: shorten(artist === undefined ? length : `${artist} · ${length}`),
    label: shorten(title),
    value: url,
  };
}

/** Fits `text` within an option, without splitting a character. */
function shorten(text: string): string {
  if (text.length <= MAX_OPTION_TEXT) return text;
  let shortened = '';
  for (const character of text) {
    if (shortened.length + character.length >= MAX_OPTION_TEXT) break;
    shortened += character;
  }
  return `${shortened.trimEnd()}…`;
}
