import { describe, expect, it } from 'vitest';

import {
  boldTitle,
  excerpt,
  markdownLink,
  trackLink,
} from '../../../../../src/infrastructure/discord/format/markdown.ts';
import { makeTrack } from '../../../../fixtures/tracks.ts';

describe(trackLink, () => {
  it('escapes markdown and brackets in the title', () => {
    const track = makeTrack({ id: 'aaaaaaaaaaa', title: '**Loud** [Live] _mix_ `x`' });

    expect(trackLink(track)).toBe(
      String.raw`[\*\*Loud\*\* \[Live\] \_mix\_ \`x\`](https://www.youtube.com/watch?v=aaaaaaaaaaa)`,
    );
  });
});

describe(markdownLink, () => {
  it('keeps a closing parenthesis in the URL from ending the link', () => {
    expect(markdownLink('Song', 'https://a.b/c_(live)')).toBe('[Song](https://a.b/c_(live%29)');
  });
});

describe(boldTitle, () => {
  it('escapes markdown in the title it makes bold', () => {
    expect(boldTitle(makeTrack({ title: '*Sun* _Ra_' }))).toBe(String.raw`**\*Sun\* \_Ra\_**`);
  });
});

describe(excerpt, () => {
  it('shortens the text before escaping its markdown', () => {
    expect(excerpt('**Bold** words', 9)).toBe(String.raw`\*\*Bold\*\*…`);
  });
});
