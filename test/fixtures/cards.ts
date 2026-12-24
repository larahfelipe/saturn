import { ComponentType } from 'discord.js';
import type { APIButtonComponent } from 'discord.js';

import type { CardPayload } from '../../src/infrastructure/discord/views/components.ts';

interface Node {
  readonly accessory?: Node;
  readonly components?: readonly Node[];
  readonly content?: string;
  readonly type: ComponentType;
}

export function buttons(payload: CardPayload): APIButtonComponent[] {
  return nodes(payload).filter(
    (node): node is APIButtonComponent & Node => node.type === ComponentType.Button,
  );
}

export function labels(payload: CardPayload): string[] {
  return buttons(payload).map((button) => ('label' in button ? (button.label ?? '') : ''));
}

export function nodes(payload: Pick<CardPayload, 'components'>): Node[] {
  const all: Node[] = [];
  const visit = (node: Node): void => {
    all.push(node);
    if (node.accessory !== undefined) visit(node.accessory);
    const children = node.components ?? [];
    for (const child of children) visit(child);
  };
  const roots = payload.components as readonly Node[];
  for (const node of roots) visit(node);
  return all;
}

export function texts(payload: CardPayload): string[] {
  return nodes(payload)
    .map(({ content }) => content)
    .filter((content) => content !== undefined);
}
