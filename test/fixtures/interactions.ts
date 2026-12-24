import { MessageFlags, MessageFlagsBitField } from 'discord.js';
import type {
  APISelectMenuOption,
  ApplicationCommandOptionChoiceData,
  Interaction,
  MessageFlagsResolvable,
} from 'discord.js';

import type {
  CardChannel,
  CardMessage,
} from '../../src/infrastructure/discord/presenters/PlayerCardPresenter.ts';
import type { CardPayload } from '../../src/infrastructure/discord/views/components.ts';
import type { HealthSource } from '../../src/infrastructure/discord/views/healthCard.ts';

export const GUILD_ID = '123456789012345678';
export const OTHER_GUILD_ID = '876543210987654321';
export const TEXT_CHANNEL_ID = '400000000000000001';
export const USER_ID = '100000000000000001';
export const VOICE_CHANNEL_ID = '200000000000000001';

export const HEALTH: HealthSource = {
  activePlayers: () => 2,
  heartbeatLatency: () => 37,
  opusPassthrough: true,
  startedAt: new Date('2026-12-01T12:00:00Z'),
  statusChannel: () => undefined,
  youtubeSignedIn: false,
};

export interface ApplicationCommandInteractionOptions {
  readonly cached?: boolean;
  readonly guildId?: string | null;
  readonly voiceChannelId?: string | null;
}

export interface AutocompleteInteractionOptions {
  readonly cached?: boolean;
  readonly guildId?: string | null;
}

export interface ButtonInteractionOptions {
  /** Whether the message the component belongs to is a card, as every current one is. */
  readonly card?: boolean;
  /** Whether the message the component belongs to is private. */
  readonly ephemeral?: boolean;
  readonly guildId?: string | null;
  readonly messageId?: string;
  readonly userId?: string;
  readonly voiceChannelId?: string | null;
}

export interface CommandInteractionOptions extends ApplicationCommandInteractionOptions {
  readonly options?: Readonly<Record<string, number | string>>;
}

export interface FakeEmbed {
  readonly description: string | null;
  readonly url: string | null;
}

export interface FakeMessageContent {
  readonly components?: readonly unknown[];
  readonly content: string;
  readonly embeds?: readonly FakeEmbed[];
}

export interface MessageCommandInteractionOptions extends ApplicationCommandInteractionOptions {
  readonly forwarded?: FakeMessageContent;
  readonly message?: FakeMessageContent;
}

export type ResponseCall =
  | { readonly method: 'deferReply' | 'deferUpdate' | 'deleteReply'; readonly options?: unknown }
  | {
      readonly method: 'editReply' | 'followUp' | 'reply' | 'update';
      readonly options: unknown;
    };

export interface SelectInteractionOptions extends ButtonInteractionOptions {
  /** The options of the select menu on the message. */
  readonly options: readonly APISelectMenuOption[];
}

export class FakeCardMessage implements CardMessage {
  deleted = false;
  readonly edits: CardPayload[] = [];
  failEdits = false;
  readonly id: string;
  readonly payload: CardPayload | undefined;

  constructor(id: string, payload?: CardPayload) {
    this.id = id;
    this.payload = payload;
  }

  delete(): Promise<void> {
    this.deleted = true;
    return Promise.resolve();
  }

  edit(payload: CardPayload): Promise<void> {
    if (this.failEdits) return Promise.reject(new Error('Missing Access'));
    this.edits.push(payload);
    return Promise.resolve();
  }
}

abstract class FakeRepliableInteraction {
  acknowledgement: Promise<void> | undefined;
  readonly channelId = TEXT_CHANNEL_ID;
  deferred = false;
  ephemeral: boolean | null = null;
  failDeletesWith: Error | undefined;
  failResponsesWith: Error | undefined;
  readonly guildId: string | null;
  readonly id = '300000000000000001';
  /** Rejects replies that use components, as Discord would if it refused them. */
  rejectComponents = false;
  replied = false;
  replyMessage = new FakeCardMessage('reply-message');
  readonly responses: ResponseCall[] = [];
  readonly user: { readonly id: string };

  constructor(guildId: string | null, userId = USER_ID) {
    this.guildId = guildId;
    this.user = { id: userId };
  }

  /** Throws unless this is the first response to the interaction. */
  acknowledgeOnce(): void {
    this.#acknowledge();
  }

  asInteraction(): Interaction {
    return this as unknown as Interaction;
  }

  async deferReply(options?: unknown): Promise<void> {
    this.#acknowledge();
    this.responses.push(
      options === undefined ? { method: 'deferReply' } : { method: 'deferReply', options },
    );
    await this.acknowledgement;
    this.deferred = true;
    this.ephemeral = hasFlag(options, MessageFlags.Ephemeral);
  }

  deleteReply(): Promise<void> {
    if (!this.deferred && !this.replied) throw new Error('Interaction was not acknowledged');
    this.#fail();
    if (this.failDeletesWith !== undefined) return Promise.reject(this.failDeletesWith);
    this.responses.push({ method: 'deleteReply' });
    return Promise.resolve();
  }

  editReply(options: unknown): Promise<FakeCardMessage> {
    if (!this.deferred && !this.replied) throw new Error('Interaction was not acknowledged');
    this.#fail();
    this.#rejectComponents(options);
    this.responses.push({ method: 'editReply', options });
    this.replied = true;
    return Promise.resolve(this.replyMessage);
  }

  followUp(options: unknown): Promise<FakeCardMessage> {
    if (!this.deferred && !this.replied) throw new Error('Interaction was not acknowledged');
    this.#fail();
    this.responses.push({ method: 'followUp', options });
    return Promise.resolve(new FakeCardMessage('follow-up-message'));
  }

  isAutocomplete(): boolean {
    return false;
  }

  isButton(): boolean {
    return false;
  }

  isChatInputCommand(): boolean {
    return false;
  }

  isMessageContextMenuCommand(): boolean {
    return false;
  }

  isRepliable(): boolean {
    return true;
  }

  isStringSelectMenu(): boolean {
    return false;
  }

  reply(options: unknown): Promise<{ resource: { message: FakeCardMessage } } | undefined> {
    this.#acknowledge();
    this.#rejectComponents(options);
    this.responses.push({ method: 'reply', options });
    this.replied = true;
    this.ephemeral = hasFlag(options, MessageFlags.Ephemeral);
    const withResponse = (options as { withResponse?: boolean }).withResponse === true;
    return Promise.resolve(withResponse ? { resource: { message: this.replyMessage } } : undefined);
  }

  #acknowledge(): void {
    if (this.deferred || this.replied) throw new Error('Interaction already acknowledged');
    this.#fail();
  }

  #fail(): void {
    if (this.failResponsesWith !== undefined) throw this.failResponsesWith;
  }

  #rejectComponents(options: unknown): void {
    if (this.rejectComponents && hasFlag(options, MessageFlags.IsComponentsV2)) {
      throw new Error('Invalid Form Body');
    }
  }
}

abstract class FakeApplicationCommandInteraction extends FakeRepliableInteraction {
  readonly commandName: string;
  readonly member: { readonly voice: { readonly channelId: string | null } };

  readonly #cached: boolean;

  constructor(commandName: string, init: ApplicationCommandInteractionOptions) {
    super(init.guildId === undefined ? GUILD_ID : init.guildId);
    this.commandName = commandName;
    this.member = {
      voice: {
        channelId: init.voiceChannelId === undefined ? VOICE_CHANNEL_ID : init.voiceChannelId,
      },
    };
    this.#cached = init.cached ?? true;
  }

  inCachedGuild(): boolean {
    return this.#cached;
  }
}

abstract class FakeComponentInteraction extends FakeRepliableInteraction {
  readonly customId: string;
  readonly member: { readonly voice: { readonly channelId: string | null } };
  readonly message: {
    readonly flags: { has(flag: MessageFlags): boolean };
    readonly id: string;
  };

  constructor(customId: string, init: ButtonInteractionOptions) {
    super(init.guildId === undefined ? GUILD_ID : init.guildId, init.userId);
    this.customId = customId;
    this.member = {
      voice: {
        channelId: init.voiceChannelId === undefined ? VOICE_CHANNEL_ID : init.voiceChannelId,
      },
    };
    const { card = true, ephemeral = false } = init;
    const flags = new MessageFlagsBitField([
      ...(card ? [MessageFlags.IsComponentsV2 as const] : []),
      ...(ephemeral ? [MessageFlags.Ephemeral as const] : []),
    ]);
    this.message = {
      flags: { has: (flag) => flags.has(flag) },
      id: init.messageId ?? 'old-message',
    };
  }

  deferUpdate(): Promise<void> {
    this.acknowledgeOnce();
    this.responses.push({ method: 'deferUpdate' });
    this.replied = true;
    return Promise.resolve();
  }

  inCachedGuild(): boolean {
    return this.guildId !== null;
  }

  update(options: unknown): Promise<void> {
    this.acknowledgeOnce();
    this.responses.push({ method: 'update', options });
    this.replied = true;
    return Promise.resolve();
  }
}

export class FakeAutocompleteInteraction {
  readonly commandName: string;
  failResponsesWith: Error | undefined;
  readonly guildId: string | null;
  readonly id = '300000000000000002';
  readonly options: { getFocused(full: true): { name: string; value: string } };
  responded = false;
  readonly responses: (readonly ApplicationCommandOptionChoiceData[])[] = [];
  readonly user = { id: USER_ID };

  readonly #cached: boolean;

  constructor(
    commandName: string,
    focused: { readonly name: string; readonly value: string },
    init: AutocompleteInteractionOptions = {},
  ) {
    this.commandName = commandName;
    this.guildId = init.guildId === undefined ? GUILD_ID : init.guildId;
    this.options = { getFocused: () => ({ ...focused }) };
    this.#cached = init.cached ?? true;
  }

  asInteraction(): Interaction {
    return this as unknown as Interaction;
  }

  inCachedGuild(): boolean {
    return this.#cached;
  }

  isAutocomplete(): boolean {
    return true;
  }

  isRepliable(): boolean {
    return false;
  }

  respond(choices: readonly ApplicationCommandOptionChoiceData[]): Promise<void> {
    if (this.responded) throw new Error('Interaction already acknowledged');
    if (this.failResponsesWith !== undefined) return Promise.reject(this.failResponsesWith);
    this.responses.push(choices);
    this.responded = true;
    return Promise.resolve();
  }
}

export class FakeButtonInteraction extends FakeComponentInteraction {
  constructor(customId: string, init: ButtonInteractionOptions = {}) {
    super(customId, init);
  }

  override isButton(): boolean {
    return true;
  }
}

export class FakeCardChannel implements CardChannel {
  failSends = false;
  /** Holds each send until `release` is called. */
  manual = false;
  readonly messages: FakeCardMessage[] = [];

  readonly #waiting: (() => void)[] = [];

  release(): void {
    this.#waiting.shift()?.();
  }

  send(payload: CardPayload): Promise<CardMessage> {
    if (this.failSends) return Promise.reject(new Error('Missing Permissions'));
    const message = new FakeCardMessage(`message-${this.messages.length + 1}`, payload);
    this.messages.push(message);
    if (!this.manual) return Promise.resolve(message);
    const { promise, resolve } = Promise.withResolvers<CardMessage>();
    this.#waiting.push(() => {
      resolve(message);
    });
    return promise;
  }
}

export class FakeCommandInteraction extends FakeApplicationCommandInteraction {
  readonly options: {
    getInteger(name: string): number | null;
    getString(name: string): string | null;
  };

  constructor(commandName: string, init: CommandInteractionOptions = {}) {
    super(commandName, init);
    const values = init.options ?? {};
    this.options = {
      getInteger: (name) => {
        const value = values[name];
        return typeof value === 'number' ? value : null;
      },
      getString: (name) => {
        const value = values[name];
        return typeof value === 'string' ? value : null;
      },
    };
  }

  override isChatInputCommand(): boolean {
    return true;
  }
}

export class FakeMessageCommandInteraction extends FakeApplicationCommandInteraction {
  readonly targetMessage: Required<FakeMessageContent> & {
    readonly messageSnapshots: ReadonlyMap<string, Required<FakeMessageContent>>;
  };

  constructor(commandName: string, init: MessageCommandInteractionOptions = {}) {
    super(commandName, init);
    const { forwarded, message = { content: '' } } = init;
    this.targetMessage = {
      ...withDefaults(message),
      messageSnapshots: new Map(
        forwarded === undefined ? [] : [['500000000000000001', withDefaults(forwarded)]],
      ),
    };
  }

  override isMessageContextMenuCommand(): boolean {
    return true;
  }
}

export class FakeOtherInteraction extends FakeRepliableInteraction {
  constructor() {
    super(GUILD_ID);
  }
}

export class FakeSelectInteraction extends FakeComponentInteraction {
  readonly component: { readonly options: readonly APISelectMenuOption[] };
  readonly values: readonly string[];

  constructor(customId: string, values: readonly string[], init: SelectInteractionOptions) {
    super(customId, init);
    this.component = { options: init.options };
    this.values = values;
  }

  override isStringSelectMenu(): boolean {
    return true;
  }
}

function hasFlag(options: unknown, flag: MessageFlags): boolean {
  const { flags = [] } = (options ?? {}) as { flags?: MessageFlagsResolvable };
  return new MessageFlagsBitField(flags).has(flag);
}

function withDefaults({
  components = [],
  content,
  embeds = [],
}: FakeMessageContent): Required<FakeMessageContent> {
  return { components, content, embeds };
}
