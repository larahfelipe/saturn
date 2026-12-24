import { missingOptionMessage } from '../copy/messages.ts';
import { privately } from '../Reply.ts';
import type { Reply } from '../Reply.ts';

export function missingOption(name: string): Reply {
  return privately(missingOptionMessage(name));
}
