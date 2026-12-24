import { PLAY_MESSAGE_COMMAND } from '../commands/commandDefinitions.ts';
import { card, text } from './components.ts';
import type { CardPayload } from './components.ts';
import { COLORS } from './theme.ts';

const STEPS = [
  '**1.** Join a voice channel',
  '**2.** Use `/play` with a song name or a YouTube link',
  '**3.** Control the music with the buttons on the player card',
].join('\n');

export function welcomeCard(): CardPayload {
  return card(COLORS.standard, [
    text('### 🪐 Saturn plays music in your voice channels'),
    text(STEPS),
    text(
      `-# A message already has the link? Pick **Apps → ${PLAY_MESSAGE_COMMAND}** on it. ` +
        'See everything else with `/help`.',
    ),
  ]);
}
