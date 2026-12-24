import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { PlaybackService } from '../../../../../../src/application/music/PlaybackService.ts';
import type { PlayerRegistry } from '../../../../../../src/application/music/PlayerRegistry.ts';
import { COMMAND_DEFINITIONS } from '../../../../../../src/infrastructure/discord/commands/commandDefinitions.ts';
import type { CommandName } from '../../../../../../src/infrastructure/discord/commands/commandDefinitions.ts';
import type { CommandHandler } from '../../../../../../src/infrastructure/discord/commands/CommandHandler.ts';
import { CommandRegistry } from '../../../../../../src/infrastructure/discord/commands/CommandRegistry.ts';
import { InteractionHandler } from '../../../../../../src/infrastructure/discord/interactions/InteractionHandler.ts';
import type { PlayerCardPresenter } from '../../../../../../src/infrastructure/discord/presenters/PlayerCardPresenter.ts';
import type { FakeResolver, RecordingLogger } from '../../../../../fixtures/fakes.ts';
import { flush, trackUrl } from '../../../../../fixtures/fakes.ts';
import { handlerWorld, playInteraction } from '../../../../../fixtures/handlerWorld.ts';
import { FakeAutocompleteInteraction, GUILD_ID } from '../../../../../fixtures/interactions.ts';

describe(InteractionHandler, () => {
  let resolver: FakeResolver;
  let registry: PlayerRegistry;
  let logger: RecordingLogger;
  let recorded: string[];
  let handlers: Record<CommandName, CommandHandler>;
  let handler: InteractionHandler;
  let cards: PlayerCardPresenter;

  beforeEach(() => {
    ({ cards, handler, handlers, logger, recorded, registry, resolver } = handlerWorld());
  });

  afterEach(() => {
    cards.dispose();
  });

  describe('autocomplete', () => {
    it.each(['play', 'playnext'])(
      'offers the text as typed, then YouTube completions, for /%s',
      async (command) => {
        resolver.completions = ['never gonna give you up', 'NEVER GONNA', 'rick roll'];
        const interaction = new FakeAutocompleteInteraction(command, {
          name: 'query',
          value: ' Never Gonna ',
        });

        await handler.handle(interaction.asInteraction());

        expect(interaction.responses).toEqual([
          [
            { name: 'Never Gonna', value: 'Never Gonna' },
            { name: 'never gonna give you up', value: 'never gonna give you up' },
            { name: 'rick roll', value: 'rick roll' },
          ],
        ]);
        expect(resolver.completed).toEqual(['never gonna']);
        expect(recorded).toEqual([]);
      },
    );

    it('offers the chapters of the current song for /seek', async () => {
      resolver.chapters = [
        { startMs: 0, title: 'Intro' },
        { startMs: 40_000, title: 'Harbor Lights' },
      ];
      await handler.handle(playInteraction().asInteraction());
      await flush();
      const interaction = new FakeAutocompleteInteraction('seek', {
        name: 'position',
        value: 'harb',
      });

      await handler.handle(interaction.asInteraction());

      expect(interaction.responses).toEqual([[{ name: '0:40 · Harbor Lights', value: '0:40' }]]);
    });

    it.each([
      ['remove', 'position'],
      ['skipto', 'position'],
      ['move', 'from'],
    ])('offers the queued songs for /%s', async (command, name) => {
      for (const id of ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc']) {
        await handler.handle(playInteraction(id).asInteraction());
      }
      const interaction = new FakeAutocompleteInteraction(command, { name, value: 'CCC' });

      await handler.handle(interaction.asInteraction());

      expect(interaction.responses).toEqual([
        [
          {
            name: '2. Track ccccccccccc · Rick Astley',
            value: `2 ${trackUrl('ccccccccccc')}`,
          },
        ],
      ]);
    });

    it('offers no choices for a command without suggestions', async () => {
      const interaction = new FakeAutocompleteInteraction('loop', { name: 'mode', value: 'tr' });

      await handler.handle(interaction.asInteraction());

      expect(interaction.responses).toEqual([[]]);
    });

    it('offers no choices outside a server', async () => {
      const interaction = new FakeAutocompleteInteraction(
        'play',
        { name: 'query', value: 'queen' },
        { cached: false, guildId: null },
      );

      await handler.handle(interaction.asInteraction());

      expect(interaction.responses).toEqual([[]]);
      expect(resolver.completed).toEqual([]);
    });

    it('offers no choices when finding them fails', async () => {
      const cause = new Error('boom');
      handler = new InteractionHandler({
        cards,
        commands: new CommandRegistry(COMMAND_DEFINITIONS, {
          ...handlers,
          play: { ...handlers.play, autocomplete: () => Promise.reject(cause) },
        }),
        logger,
        metrics: { recordCommand: () => undefined },
        playback: new PlaybackService(registry, resolver),
      });
      const interaction = new FakeAutocompleteInteraction('play', { name: 'query', value: 'q' });

      await handler.handle(interaction.asInteraction());

      expect(interaction.responses).toEqual([[]]);
      expect(logger.contextOf('error', 'autocomplete failed')).toEqual({
        command: 'play',
        err: cause,
        guildId: GUILD_ID,
        interactionId: interaction.id,
      });
    });

    it('logs instead of rejecting when Discord refuses the choices', async () => {
      const interaction = new FakeAutocompleteInteraction('play', { name: 'query', value: 'q' });
      interaction.failResponsesWith = new Error('Unknown interaction');

      await expect(handler.handle(interaction.asInteraction())).resolves.toBeUndefined();

      expect(logger.at('warn').map(({ message }) => message)).toEqual([
        'failed to respond to autocomplete',
      ]);
      expect(logger.at('error')).toEqual([]);
    });
  });
});
