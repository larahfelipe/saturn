import { card, text } from './components.ts';
import type { CardPayload } from './components.ts';
import { COLORS } from './theme.ts';

export function noticeCard(message: string): CardPayload {
  return card(COLORS.standard, [text(message)]);
}
