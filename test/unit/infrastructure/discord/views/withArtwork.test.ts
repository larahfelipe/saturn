import { ComponentType } from 'discord.js';
import { describe, expect, it } from 'vitest';

import { text } from '../../../../../src/infrastructure/discord/views/components.ts';
import { withArtwork } from '../../../../../src/infrastructure/discord/views/withArtwork.ts';

const TEXTS = [text('one'), text('two')] as const;

describe(withArtwork, () => {
  it('puts the artwork beside the texts', () => {
    expect(withArtwork('https://i.ytimg.com/a.jpg', 'Neon Harbor', TEXTS)).toEqual([
      {
        accessory: {
          description: 'Neon Harbor',
          media: { url: 'https://i.ytimg.com/a.jpg' },
          type: ComponentType.Thumbnail,
        },
        components: TEXTS,
        type: ComponentType.Section,
      },
    ]);
  });

  it('leaves the texts on their own without artwork', () => {
    expect(withArtwork(undefined, 'Neon Harbor', TEXTS)).toEqual(TEXTS);
  });
});
