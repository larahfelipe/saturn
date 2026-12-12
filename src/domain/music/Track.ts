import { InvalidTrackError } from './errors.ts';

export interface Track {
  readonly artist: TrackArtist | undefined;
  readonly artworkUrl: string | undefined;
  /** In playback order; the first starts at 0. None for a live stream. */
  readonly chapters: readonly TrackChapter[];
  readonly durationMs: number;
  readonly id: string;
  readonly requestedBy: string;
  readonly title: string;
  readonly url: string;
}

export interface TrackArtist {
  readonly name: string;
  readonly url: string | undefined;
}

export interface TrackChapter {
  readonly startMs: number;
  /** May be empty. */
  readonly title: string;
}

/** The index of the chapter playing at `positionMs`, or -1 without chapters. */
export function chapterAt(chapters: readonly TrackChapter[], positionMs: number): number {
  return chapters.findLastIndex(({ startMs }) => startMs <= positionMs);
}

export function createTrack(props: Track): Track {
  const title = props.title.trim();
  if (props.id.length === 0) throw new InvalidTrackError('id');
  if (title.length === 0) throw new InvalidTrackError('title');
  if (!URL.canParse(props.url)) throw new InvalidTrackError('url');
  if (props.artworkUrl !== undefined && !URL.canParse(props.artworkUrl)) {
    throw new InvalidTrackError('artworkUrl');
  }
  if (!Number.isSafeInteger(props.durationMs) || props.durationMs < 0) {
    throw new InvalidTrackError('durationMs');
  }
  if (props.requestedBy.length === 0) throw new InvalidTrackError('requestedBy');
  const artist = props.artist === undefined ? undefined : createArtist(props.artist);
  const chapters = createChapters(props.chapters, props.durationMs);

  return Object.freeze({ ...props, artist, chapters, title });
}

function createArtist({ name, url }: TrackArtist): TrackArtist {
  const trimmed = name.trim();
  if (trimmed.length === 0) throw new InvalidTrackError('artist');
  if (url !== undefined && !URL.canParse(url)) throw new InvalidTrackError('artist');
  return Object.freeze({ name: trimmed, url });
}

function createChapters(
  chapters: readonly TrackChapter[],
  durationMs: number,
): readonly TrackChapter[] {
  const valid = chapters.every(
    ({ startMs }, index) =>
      Number.isSafeInteger(startMs) &&
      startMs < durationMs &&
      (index === 0 ? startMs === 0 : startMs > (chapters[index - 1]?.startMs ?? 0)),
  );
  if (!valid) throw new InvalidTrackError('chapters');
  return Object.freeze(
    chapters.map(({ startMs, title }) => Object.freeze({ startMs, title: title.trim() })),
  );
}
