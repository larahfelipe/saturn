export class GuildTurns {
  readonly #turns = new Map<string, Promise<undefined>>();

  /**
   * Runs `execute` once `acknowledgement` succeeded and the previous deferred command
   * of the guild has been executed, so commands reach the player in arrival
   * order however long Discord takes to acknowledge each one.
   */
  async run<T>(
    guildId: string,
    acknowledgement: Promise<unknown>,
    execute: () => Promise<T> | T,
  ): Promise<T> {
    acknowledgement.catch(() => undefined);
    const previous = this.#turns.get(guildId);
    const { promise: turn, resolve: release } = Promise.withResolvers<undefined>();
    this.#turns.set(guildId, turn);
    try {
      await previous;
      await acknowledgement;
      const reply = execute();
      release(undefined);
      return await reply;
    } finally {
      release(undefined);
      if (this.#turns.get(guildId) === turn) this.#turns.delete(guildId);
    }
  }
}
