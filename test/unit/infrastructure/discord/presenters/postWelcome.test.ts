import { beforeEach, describe, expect, it } from 'vitest';

import { postWelcome } from '../../../../../src/infrastructure/discord/presenters/postWelcome.ts';
import type { CardPayload } from '../../../../../src/infrastructure/discord/views/components.ts';
import { texts } from '../../../../fixtures/cards.ts';
import { RecordingLogger } from '../../../../fixtures/fakes.ts';

const GUILD = '123456789012345678';

describe(postWelcome, () => {
  let logger: RecordingLogger;

  beforeEach(() => {
    logger = new RecordingLogger();
  });

  it('posts how to start music, once', async () => {
    const sent: CardPayload[] = [];
    const systemChannel = {
      send: (payload: CardPayload) => {
        sent.push(payload);
        return Promise.resolve();
      },
    };

    await postWelcome({ guildId: GUILD, systemChannel }, logger);

    expect(sent).toHaveLength(1);
    expect(sent.flatMap((payload) => texts(payload))).toEqual([
      '### 🪐 Saturn plays music in your voice channels',
      '**1.** Join a voice channel\n**2.** Use `/play` with a song name or a YouTube link\n**3.** Control the music with the buttons on the player card',
      '-# A message already has the link? Pick **Apps → Play in Saturn** on it. See everything else with `/help`.',
    ]);
    expect(logger.entries).toEqual([]);
  });

  it('stays quiet in a server without a channel it may post in', async () => {
    await postWelcome({ guildId: GUILD, systemChannel: undefined }, logger);

    expect(logger.contextOf('info', 'no channel for the welcome message')).toEqual({
      guildId: GUILD,
    });
  });

  it('logs a post Discord refused instead of rejecting', async () => {
    const error = new Error('Missing Access');
    const systemChannel = { send: () => Promise.reject(error) };

    await postWelcome({ guildId: GUILD, systemChannel }, logger);

    expect(logger.contextOf('warn', 'failed to post the welcome message')).toEqual({
      err: error,
      guildId: GUILD,
    });
  });
});
