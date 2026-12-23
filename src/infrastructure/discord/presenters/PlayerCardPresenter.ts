import type { TrackFailure } from '../../../application/errors.ts';
import { MAX_QUEUE_LENGTH } from '../../../application/music/GuildPlayer.ts';
import type { NowPlaying } from '../../../application/music/GuildPlayer.ts';
import type { Logger } from '../../../application/ports/Logger.ts';
import type {
  PlaybackEndReason,
  PlaybackObserver,
} from '../../../application/ports/PlaybackObserver.ts';
import { chapterAt } from '../../../domain/music/Track.ts';
import type { Track } from '../../../domain/music/Track.ts';
import type { CardNote } from '../views/cardNote.ts';
import type { CardPayload } from '../views/components.ts';
import { endedCard } from '../views/endedCard.ts';
import type { EndedCardView } from '../views/endedCard.ts';
import { playerCard } from '../views/playerCard.ts';

export interface CardChannel {
  send(payload: CardPayload): Promise<CardMessage>;
}

/** A reply that becomes the live card once Discord has sent it. */
export interface CardClaim {
  readonly payload: CardPayload;
  /** Takes the sent reply, or `undefined` when sending it failed. */
  settle(message: CardMessage | undefined): void;
}

export interface CardClaimOptions {
  readonly progress?: boolean;
  /** Replaces a card already posted for the current track, instead of only a pending one. */
  readonly replace?: boolean;
}

export interface CardMessage {
  delete(): Promise<unknown>;
  edit(payload: CardPayload): Promise<unknown>;
  readonly id: string;
}

export interface EndedSession {
  readonly last: Track;
  /** Each song once, in the order it first played; at most a full queue. */
  readonly played: readonly Track[];
}

export interface PlaybackView {
  nowPlaying(guildId: string): NowPlaying | undefined;
  upcoming(guildId: string): readonly Track[];
}

export interface PlayerCardPresenterOptions {
  readonly channels: (channelId: string) => CardChannel | undefined;
  readonly logger: Logger;
  readonly now?: () => number;
  readonly playback: PlaybackView;
  readonly updateDelayMs?: number;
}

export const CARD_UPDATE_DELAY_MS = 1000;

interface LiveCard {
  busy: boolean;
  channelId: string | undefined;
  /** Edits the card when the next chapter starts, since the chapter line does not update itself. */
  chapterTimer: ReturnType<typeof setTimeout> | undefined;
  claims: number;
  /** Posting failed; the session carries on without a card. */
  disabled: boolean;
  ended: EndedCardView | undefined;
  message: CardMessage | undefined;
  note: CardNote | undefined;
  /** Whether the note stays for the track that starts next, as a skip or previous does. */
  noteCarries: boolean;
  pending: 'edit' | 'post' | undefined;
  readonly recap: Recap;
  shown: string | undefined;
  timer: ReturnType<typeof setTimeout> | undefined;
  warned: boolean;
}

interface Recap {
  /** Counts as played once the next track starts or playback ends, unless it fails first. */
  current: Track | undefined;
  last: Track | undefined;
  readonly played: Map<string, Track>;
  readonly requesters: Set<string>;
  songs: number;
  readonly startedAt: number;
}

/**
 * Keeps one live player card per guild: posts it when a track starts, in the
 * channel last used for `play`, deletes the previous one, and edits it when
 * playback changes. Bursts of changes become one edit, with at most one
 * request to Discord in flight per card. Replies to commands and button
 * presses can take the card's place, so Discord gets one message instead of two.
 */
export class PlayerCardPresenter implements PlaybackObserver {
  #attribution: { readonly guildId: string; readonly note: CardNote } | undefined;
  readonly #cards = new Map<string, LiveCard>();
  readonly #channelIds = new Map<string, string>();
  readonly #channels: (channelId: string) => CardChannel | undefined;
  readonly #logger: Logger;
  readonly #now: () => number;
  readonly #offers = new Map<string, { readonly card: LiveCard; readonly session: EndedSession }>();
  readonly #playback: PlaybackView;
  readonly #updateDelayMs: number;

  constructor(options: PlayerCardPresenterOptions) {
    this.#channels = options.channels;
    this.#logger = options.logger;
    this.#now = options.now ?? Date.now;
    this.#playback = options.playback;
    this.#updateDelayMs = options.updateDelayMs ?? CARD_UPDATE_DELAY_MS;
  }

  /**
   * Applies a change a member asked for, so the card can say who made it.
   * Playback that ends during the change, as a stop does, ends with the note.
   * `changed` tells from the result whether anything changed; true does.
   */
  attribute<T>(
    guildId: string,
    note: CardNote,
    change: () => T,
    changed: (result: T) => boolean = (result) => result === true,
  ): T {
    const outer = this.#attribution;
    this.#attribution = { guildId, note };
    let result: T;
    try {
      result = change();
    } finally {
      this.#attribution = outer;
    }
    const card = this.#cards.get(guildId);
    if (card !== undefined && note.kind !== 'stop' && changed(result)) {
      card.note = note;
      card.noteCarries = note.kind === 'skip' || note.kind === 'previous';
      this.#change(guildId, card);
    }
    return result;
  }

  /** Renders the current track as a reply that will take the card's place. */
  claim(guildId: string, options: CardClaimOptions = {}): CardClaim | undefined {
    const card = this.#cards.get(guildId);
    if (card === undefined || card.ended !== undefined) return undefined;
    const posting = card.pending === 'post';
    if (!posting && options.replace !== true) return undefined;
    const payload = this.#render(guildId, card, options.progress);
    if (payload === undefined) return undefined;
    card.claims++;
    this.#satisfy(card);
    let settled = false;
    return {
      payload,
      settle: (message) => {
        if (settled) return;
        settled = true;
        this.#settle(guildId, card, { message, payload, posting });
      },
    };
  }

  dispose(): void {
    for (const card of this.#cards.values()) {
      clearTimeout(card.timer);
      clearTimeout(card.chapterTimer);
    }
    this.#cards.clear();
    this.#channelIds.clear();
    this.#offers.clear();
  }

  endedSession(guildId: string, messageId: string): EndedSession | undefined {
    const offer = this.#offers.get(guildId);
    return offer?.card.message?.id === messageId ? offer.session : undefined;
  }

  isLive(guildId: string, messageId: string): boolean {
    return this.#cards.get(guildId)?.message?.id === messageId;
  }

  playbackChanged(guildId: string): void {
    const card = this.#cards.get(guildId);
    if (card !== undefined) this.#change(guildId, card);
  }

  playbackEnded(guildId: string, reason: PlaybackEndReason): void {
    const card = this.#cards.get(guildId);
    if (card === undefined) return;
    this.#cards.delete(guildId);
    this.#channelIds.delete(guildId);
    clearTimeout(card.timer);
    card.timer = undefined;
    clearTimeout(card.chapterTimer);
    card.chapterTimer = undefined;
    const { recap } = card;
    countPlayed(recap);
    const attribution = this.#attribution?.guildId === guildId ? this.#attribution : undefined;
    const { last } = recap;
    if (last !== undefined) {
      this.#offers.set(guildId, {
        card,
        session: { last, played: recap.played.values().toArray() },
      });
    }
    card.ended = {
      channelId: card.channelId,
      guildId,
      note: attribution?.note ?? (card.noteCarries ? card.note : undefined),
      offers: last !== undefined,
      reason,
      recap: {
        durationMs: this.#now() - recap.startedAt,
        requesters: recap.requesters.size,
        songs: recap.songs,
      },
    };
    void this.#flush(guildId, card);
  }

  /** Marks the card as needing an edit, after a button update that failed. */
  refresh(guildId: string): void {
    const card = this.#cards.get(guildId);
    if (card === undefined) return;
    card.shown = undefined;
    this.#change(guildId, card);
  }

  /** Renders the card for a button pressed on it, unless an edit would race it. */
  respond(guildId: string, messageId: string): CardPayload | undefined {
    const card = this.#cards.get(guildId);
    if (
      card === undefined ||
      card.ended !== undefined ||
      card.busy ||
      card.claims > 0 ||
      card.pending === 'post' ||
      card.message?.id !== messageId
    ) {
      return undefined;
    }
    const payload = this.#render(guildId, card);
    if (payload === undefined) return undefined;
    this.#satisfy(card);
    card.shown = JSON.stringify(payload);
    return payload;
  }

  /**
   * Has the next card, or the ended one, say which song was skipped and why,
   * or how many in a row were. A song that failed does not count as played.
   */
  trackFailed(guildId: string, track: Track, failure: TrackFailure): void {
    const card = this.#cards.get(guildId);
    if (card === undefined) return;
    card.recap.songs--;
    card.recap.current = undefined;
    const count = card.note?.kind === 'failed' ? card.note.count + 1 : 1;
    card.note = { count, failure, kind: 'failed', track };
    card.noteCarries = true;
  }

  trackStarted(guildId: string, track: Track): void {
    let card = this.#cards.get(guildId);
    if (card === undefined) {
      this.#withdrawOffer(guildId);
      card = newCard(this.#now());
      this.#cards.set(guildId, card);
    }
    countPlayed(card.recap);
    card.recap.current = track;
    card.recap.songs++;
    card.recap.requesters.add(track.requestedBy);
    if (card.noteCarries) card.noteCarries = false;
    else card.note = undefined;
    card.channelId = this.#playback.nowPlaying(guildId)?.channelId ?? card.channelId;
    card.pending = 'post';
    this.#schedule(guildId, card);
  }

  /** Posts later cards of the guild in this channel; a card that could not be posted tries again. */
  useChannel(guildId: string, channelId: string): void {
    if (this.#channelIds.get(guildId) === channelId) return;
    this.#channelIds.set(guildId, channelId);
    const card = this.#cards.get(guildId);
    if (card?.disabled !== true) return;
    card.disabled = false;
    card.warned = false;
    if (card.message === undefined) card.pending = 'post';
    this.#schedule(guildId, card);
  }

  #change(guildId: string, card: LiveCard): void {
    card.pending ??= 'edit';
    this.#schedule(guildId, card);
  }

  async #edit(card: LiveCard, message: CardMessage, payload: CardPayload): Promise<void> {
    const shown = JSON.stringify(payload);
    if (shown === card.shown) return;
    try {
      await message.edit(payload);
      card.shown = shown;
    } catch (error) {
      this.#unavailable(card, error);
    }
  }

  async #flush(guildId: string, card: LiveCard): Promise<void> {
    if (card.busy || card.claims > 0) return;
    card.busy = true;
    try {
      for (;;) {
        const { ended, message } = card;
        if (ended !== undefined) {
          if (message === undefined) return;
          await this.#edit(card, message, endedCard(ended));
          if (card.ended === ended) return;
          continue;
        }
        const { pending } = card;
        card.pending = undefined;
        if (pending === undefined || card.disabled) return;
        const payload = this.#render(guildId, card);
        if (payload === undefined) return;
        if (pending === 'post' || message === undefined) await this.#post(guildId, card, payload);
        else await this.#edit(card, message, payload);
      }
    } finally {
      card.busy = false;
    }
  }

  /** Every render shows the playback as it is, so it also times the edit for the next chapter. */
  #followChapters(guildId: string, card: LiveCard, current: NowPlaying | undefined): void {
    clearTimeout(card.chapterTimer);
    card.chapterTimer = undefined;
    if (current === undefined || current.paused) return;
    const { elapsedMs, track } = current;
    const next = track.chapters[chapterAt(track.chapters, elapsedMs) + 1];
    if (next === undefined) return;
    card.chapterTimer = setTimeout(() => {
      card.chapterTimer = undefined;
      this.#change(guildId, card);
    }, next.startMs - elapsedMs);
  }

  async #post(guildId: string, card: LiveCard, payload: CardPayload): Promise<void> {
    const channelId = this.#channelIds.get(guildId);
    const channel = channelId === undefined ? undefined : this.#channels(channelId);
    if (channel === undefined) {
      this.#unavailable(card, undefined);
      return;
    }
    try {
      this.#replace(card, await channel.send(payload));
      card.shown = JSON.stringify(payload);
    } catch (error) {
      this.#unavailable(card, error);
    }
  }

  #render(guildId: string, card: LiveCard, progress = false): CardPayload | undefined {
    const current = this.#playback.nowPlaying(guildId);
    this.#followChapters(guildId, card, current);
    if (current === undefined) return undefined;
    card.channelId = current.channelId ?? card.channelId;
    return playerCard({
      current,
      guildId,
      note: card.note,
      now: this.#now(),
      progress,
      upcoming: this.#playback.upcoming(guildId),
    });
  }

  #replace(card: LiveCard, message: CardMessage): void {
    const previous = card.message;
    card.message = message;
    card.disabled = false;
    if (previous === undefined || previous.id === message.id) return;
    previous.delete().catch((error: unknown) => {
      this.#logger.debug({ err: error }, 'old player card not deleted');
    });
  }

  #satisfy(card: LiveCard): void {
    card.pending = undefined;
    clearTimeout(card.timer);
    card.timer = undefined;
  }

  #schedule(guildId: string, card: LiveCard): void {
    if (card.timer !== undefined || card.ended !== undefined) return;
    card.timer = setTimeout(() => {
      card.timer = undefined;
      void this.#flush(guildId, card);
    }, this.#updateDelayMs);
  }

  #settle(
    guildId: string,
    card: LiveCard,
    reply: {
      readonly message: CardMessage | undefined;
      readonly payload: CardPayload;
      readonly posting: boolean;
    },
  ): void {
    card.claims--;
    if (reply.message === undefined) {
      if (reply.posting) card.pending = 'post';
    } else {
      this.#replace(card, reply.message);
      card.shown = JSON.stringify(reply.payload);
    }
    if (card.ended !== undefined) void this.#flush(guildId, card);
    else if (card.pending !== undefined) this.#schedule(guildId, card);
  }

  #unavailable(card: LiveCard, error: unknown): void {
    card.disabled = true;
    card.message = undefined;
    if (card.warned) return;
    card.warned = true;
    this.#logger.warn({ err: error }, 'player card unavailable');
  }

  #withdrawOffer(guildId: string): void {
    const offer = this.#offers.get(guildId);
    if (offer === undefined) return;
    this.#offers.delete(guildId);
    const { card } = offer;
    if (card.ended === undefined) return;
    card.ended = { ...card.ended, offers: false };
    void this.#flush(guildId, card);
  }
}

function countPlayed(recap: Recap): void {
  const { current, played } = recap;
  if (current === undefined) return;
  recap.current = undefined;
  recap.last = current;
  if (played.size < MAX_QUEUE_LENGTH && !played.has(current.url)) played.set(current.url, current);
}

function newCard(now: number): LiveCard {
  return {
    busy: false,
    channelId: undefined,
    chapterTimer: undefined,
    claims: 0,
    disabled: false,
    ended: undefined,
    message: undefined,
    note: undefined,
    noteCarries: false,
    pending: undefined,
    recap: {
      current: undefined,
      last: undefined,
      played: new Map(),
      requesters: new Set(),
      songs: 0,
      startedAt: now,
    },
    shown: undefined,
    timer: undefined,
    warned: false,
  };
}
