import { InvalidTrackError } from './errors.ts';

export interface Track {
  readonly artist: TrackArtist | undefined;
  readonly artworkUrl: string | undefined;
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

  return Object.freeze({ ...props, artist, title });
}

function createArtist({ name, url }: TrackArtist): TrackArtist {
  const trimmed = name.trim();
  if (trimmed.length === 0) throw new InvalidTrackError('artist');
  if (url !== undefined && !URL.canParse(url)) throw new InvalidTrackError('artist');
  return Object.freeze({ name: trimmed, url });
}
