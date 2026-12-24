import { once } from 'node:events';

import {
  ActivityType,
  ChannelType,
  Client,
  Events,
  GatewayIntentBits,
  PermissionFlagsBits,
  Routes,
  Status,
} from 'discord.js';
import type { Guild, Interaction, VoiceBasedChannel } from 'discord.js';

import { VoiceChannelUnusableError } from '../../application/errors.ts';
import type { VoiceChannelProblem } from '../../application/errors.ts';
import type { ListenerUpdate } from '../../application/music/PlaybackService.ts';
import type { Logger } from '../../application/ports/Logger.ts';
import type { VoiceTarget } from '../../application/ports/Voice.ts';
import type { VoiceChannelInfo } from '../audio/VoiceConnectionManager.ts';
import type { CommandRegistry } from './commands/CommandRegistry.ts';
import type { CardChannel } from './presenters/PlayerCardPresenter.ts';
import type { JoinedGuild, WelcomeChannel } from './presenters/postWelcome.ts';
import type { StatusChannel } from './presenters/VoiceStatusPresenter.ts';

export interface DiscordClientOptions {
  readonly activityStatus: string | undefined;
  readonly logger: Logger;
  readonly token: string;
}

/** Saturn clears the status after leaving the channel, which needs Manage Channels too. */
const STATUS_PERMISSIONS = [
  PermissionFlagsBits.SetVoiceChannelStatus,
  PermissionFlagsBits.ManageChannels,
];

const POST_PERMISSIONS = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages];

export class DiscordClient {
  get guildCount(): number {
    return this.#client.guilds.cache.size;
  }
  get heartbeatLatency(): number {
    return this.#client.ws.ping;
  }

  get isConnected(): boolean {
    return this.#client.isReady() && this.#client.ws.status === Status.Ready;
  }

  readonly #activityStatus: string | undefined;
  /** Replies quote song titles and names that members control; none of them may ping anyone. */
  readonly #client = new Client({
    allowedMentions: { parse: [], repliedUser: false },
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
  });
  readonly #logger: Logger;
  #onGatewayLost: ((code: number) => void) | undefined;
  #onGatewayReconnecting: (() => void) | undefined;
  #stopping = false;
  readonly #token: string;

  constructor(options: DiscordClientOptions) {
    this.#token = options.token;
    this.#activityStatus = options.activityStatus;
    this.#logger = options.logger;
    this.#client.on(Events.Error, (error) => {
      this.#logger.error({ err: error }, 'discord client error');
    });
    this.#client.on(Events.Warn, (message) => {
      this.#logger.warn({ detail: message }, 'discord client warning');
    });
    this.#client.on(Events.ShardDisconnect, (event, shardId) => {
      if (this.#stopping) return;
      this.#logger.error({ code: event.code, shardId }, 'discord gateway closed permanently');
      this.#onGatewayLost?.(event.code);
    });
    this.#client.on(Events.ShardReconnecting, (shardId) => {
      if (this.#stopping) return;
      this.#logger.warn({ shardId }, 'discord gateway reconnecting');
      this.#onGatewayReconnecting?.();
    });
    this.#client.on(Events.ShardResume, (shardId) => {
      this.#logger.info({ shardId }, 'discord gateway resumed');
    });
  }

  onGatewayLost(handler: (code: number) => void): void {
    this.#onGatewayLost = handler;
  }

  onGatewayReconnecting(handler: () => void): void {
    this.#onGatewayReconnecting = handler;
  }

  onGuildJoin(handler: (joined: JoinedGuild) => Promise<void>): void {
    this.#client.on(Events.GuildCreate, (guild) => {
      void handler({ guildId: guild.id, systemChannel: postableSystemChannel(guild) });
    });
  }

  onInteraction(handler: (interaction: Interaction) => Promise<void>): void {
    this.#client.on(Events.InteractionCreate, (interaction) => {
      void handler(interaction);
    });
  }

  onListenersChange(handler: (update: ListenerUpdate) => void): void {
    this.#client.on(Events.VoiceStateUpdate, (previous, current) => {
      const botId = this.#client.user?.id;
      if (botId === undefined || previous.channelId === current.channelId) return;
      const { guild } = current;
      const channelId = guild.voiceStates.cache.get(botId)?.channelId;
      if (!channelId || (channelId !== previous.channelId && channelId !== current.channelId)) {
        return;
      }
      handler({ channelId, guildId: guild.id, listeners: countListeners(guild, channelId, botId) });
    });
  }

  async start(commands: CommandRegistry): Promise<void> {
    const login = new AbortController();
    const ready = once(this.#client, Events.ClientReady, { signal: login.signal });
    ready.catch(() => undefined);
    try {
      await this.#client.login(this.#token);
      await ready;
    } catch (error) {
      login.abort();
      throw error;
    }
    const client = this.#client;
    if (!client.isReady()) throw new Error('Discord client is not ready');
    this.#logger.info({ guilds: client.guilds.cache.size, user: client.user.tag }, 'discord ready');

    await commands.sync(client.application.commands);
    this.#logger.info({ count: commands.definitions.length }, 'commands synchronized');

    if (this.#activityStatus !== undefined) {
      client.user.setActivity({ name: this.#activityStatus, type: ActivityType.Custom });
    }
  }

  statusChannel(channelId: string): StatusChannel | undefined {
    const channel = this.#client.channels.cache.get(channelId);
    if (channel?.type !== ChannelType.GuildVoice) return undefined;
    const me = channel.guild.members.me;
    return {
      canShowStatus: me !== null && channel.permissionsFor(me).has(STATUS_PERMISSIONS),
      setStatus: async (status) => {
        await this.#client.rest.put(Routes.channelVoiceStatus(channelId), { body: { status } });
      },
    };
  }

  async stop(): Promise<void> {
    this.#stopping = true;
    await this.#client.destroy();
  }

  textChannel(channelId: string): CardChannel | undefined {
    const channel = this.#client.channels.cache.get(channelId);
    if (channel?.isSendable() !== true) return undefined;
    return { send: (payload) => channel.send(payload) };
  }

  voiceChannel(target: VoiceTarget): VoiceChannelInfo | undefined {
    const guild = this.#client.guilds.cache.get(target.guildId);
    const channel = guild?.channels.cache.get(target.channelId);
    if (guild === undefined || channel?.isVoiceBased() !== true) return undefined;
    const problem = voiceChannelProblem(guild, channel);
    if (problem !== undefined) throw new VoiceChannelUnusableError(problem);
    return { adapterCreator: guild.voiceAdapterCreator, bitrate: channel.bitrate };
  }
}

function countListeners(guild: Guild, channelId: string, botId: string): number {
  return guild.voiceStates.cache.filter(
    (state) =>
      state.channelId === channelId && state.id !== botId && state.member?.user.bot !== true,
  ).size;
}

function postableSystemChannel(guild: Guild): WelcomeChannel | undefined {
  const { members, systemChannel } = guild;
  if (
    systemChannel === null ||
    members.me === null ||
    !systemChannel.permissionsFor(members.me).has(POST_PERMISSIONS)
  )
    return undefined;
  return { send: (payload) => systemChannel.send(payload) };
}

function voiceChannelProblem(
  guild: Guild,
  channel: VoiceBasedChannel,
): VoiceChannelProblem | undefined {
  if (channel.type === ChannelType.GuildStageVoice) return 'stage';
  if (channel.id === guild.afkChannelId) return 'afk';
  if (guild.members.me === null) return undefined;
  if (!channel.joinable) return channel.full ? 'full' : 'missing-permissions';
  if (!channel.speakable) return 'missing-permissions';
  return undefined;
}
