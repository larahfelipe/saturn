import { ComponentType } from 'discord.js';
import type { APIComponentInContainer, APITextDisplayComponent } from 'discord.js';

import { truncate } from '../format/text.ts';

const MAX_THUMBNAIL_DESCRIPTION = 1024;

/** Discord allows one to three texts beside a thumbnail. */
type SectionTexts = readonly [
  APITextDisplayComponent,
  APITextDisplayComponent?,
  APITextDisplayComponent?,
];

export function withArtwork(
  artworkUrl: string | undefined,
  description: string,
  texts: SectionTexts,
): APIComponentInContainer[] {
  const components = texts.filter((component) => component !== undefined);
  if (artworkUrl === undefined) return components;
  return [
    {
      accessory: {
        description: truncate(description, MAX_THUMBNAIL_DESCRIPTION),
        media: { url: artworkUrl },
        type: ComponentType.Thumbnail,
      },
      components,
      type: ComponentType.Section,
    },
  ];
}
