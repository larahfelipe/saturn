import { ComponentType, MessageFlags } from 'discord.js';
import type {
  APIActionRowComponent,
  APIButtonComponent,
  APIComponentInContainer,
  APIMessageTopLevelComponent,
  APITextDisplayComponent,
} from 'discord.js';

export interface CardPayload {
  readonly allowedMentions: { readonly parse: readonly [] };
  readonly components: readonly APIMessageTopLevelComponent[];
  readonly flags: MessageFlags.IsComponentsV2;
}

export function card(accent: number, components: readonly APIComponentInContainer[]): CardPayload {
  return {
    allowedMentions: { parse: [] },
    components: [
      { accent_color: accent, components: [...components], type: ComponentType.Container },
    ],
    flags: MessageFlags.IsComponentsV2,
  };
}

export function row(components: APIButtonComponent[]): APIActionRowComponent<APIButtonComponent> {
  return { components, type: ComponentType.ActionRow };
}

export function text(content: string): APITextDisplayComponent {
  return { content, type: ComponentType.TextDisplay };
}
