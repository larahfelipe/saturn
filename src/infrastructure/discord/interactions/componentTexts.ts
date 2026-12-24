import { ComponentType } from 'discord.js';
import type { ComponentInContainer, Message, TextDisplayComponent } from 'discord.js';

type MessageComponent = ComponentInContainer | Message['components'][number] | TextDisplayComponent;

export function componentTexts(components: readonly MessageComponent[]): string[] {
  return components.flatMap((component) => {
    if (component.type === ComponentType.TextDisplay) return component.content;
    const nested =
      component.type === ComponentType.Container || component.type === ComponentType.Section;
    return nested ? componentTexts(component.components) : [];
  });
}
