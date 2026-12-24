import { describe, expect, it } from 'vitest';

import { GuildTurns } from '../../../../../src/infrastructure/discord/interactions/GuildTurns.ts';
import { flushTimers } from '../../../../fixtures/fakes.ts';

function recorder(): { ran: string[]; turn: (name: string) => () => string } {
  const ran: string[] = [];
  return {
    ran,
    turn: (name) => () => {
      ran.push(name);
      return name;
    },
  };
}

describe(GuildTurns, () => {
  it('runs once the acknowledgement succeeds and resolves with what it returns', async () => {
    const turns = new GuildTurns();
    const { ran, turn } = recorder();
    const acknowledgement = Promise.withResolvers<undefined>();

    const first = turns.run('guild', acknowledgement.promise, turn('first'));
    await Promise.resolve();
    expect(ran).toStrictEqual([]);

    acknowledgement.resolve(undefined);

    await expect(first).resolves.toBe('first');
    expect(ran).toStrictEqual(['first']);
  });

  it('runs the turns of a guild in arrival order, whichever acknowledgement succeeds first', async () => {
    const turns = new GuildTurns();
    const { ran, turn } = recorder();
    const acknowledgement = Promise.withResolvers<undefined>();

    const first = turns.run('guild', acknowledgement.promise, turn('first'));
    const second = turns.run('guild', Promise.resolve(), turn('second'));
    await Promise.resolve();
    expect(ran).toStrictEqual([]);

    acknowledgement.resolve(undefined);
    await Promise.all([first, second]);

    expect(ran).toStrictEqual(['first', 'second']);
  });

  it('lets the next turn start once the previous one has started, without waiting for its result', async () => {
    const turns = new GuildTurns();
    const { ran, turn } = recorder();
    const slowReply = Promise.withResolvers<string>();

    const first = turns.run('guild', Promise.resolve(), () => {
      turn('first')();
      return slowReply.promise;
    });
    await turns.run('guild', Promise.resolve(), turn('second'));

    expect(ran).toStrictEqual(['first', 'second']);

    slowReply.resolve('late');
    await expect(first).resolves.toBe('late');
  });

  it('does not make other guilds wait', async () => {
    const turns = new GuildTurns();
    const { ran, turn } = recorder();
    const acknowledgement = Promise.withResolvers<undefined>();

    const blocked = turns.run('guild-1', acknowledgement.promise, turn('guild-1'));
    await turns.run('guild-2', Promise.resolve(), turn('guild-2'));

    expect(ran).toStrictEqual(['guild-2']);

    acknowledgement.resolve(undefined);
    await blocked;
    expect(ran).toStrictEqual(['guild-2', 'guild-1']);
  });

  it('rejects a turn whose acknowledgement failed, without running it or holding up the next', async () => {
    const turns = new GuildTurns();
    const { ran, turn } = recorder();
    const acknowledgement = Promise.withResolvers<undefined>();
    const failure = new Error('Unknown interaction');

    const outcomes = Promise.allSettled([
      turns.run('guild', acknowledgement.promise, turn('first')),
      turns.run('guild', Promise.reject(failure), turn('second')),
      turns.run('guild', Promise.resolve(), turn('third')),
    ]);
    await flushTimers();
    acknowledgement.resolve(undefined);

    expect(await outcomes).toStrictEqual([
      { status: 'fulfilled', value: 'first' },
      { reason: failure, status: 'rejected' },
      { status: 'fulfilled', value: 'third' },
    ]);
    expect(ran).toStrictEqual(['first', 'third']);
  });

  it('rejects a turn that throws, without holding up the next', async () => {
    const turns = new GuildTurns();
    const failure = new Error('lookup failed');

    const failed = turns.run('guild', Promise.resolve(), () => {
      throw failure;
    });
    const next = turns.run('guild', Promise.resolve(), () => 'next');

    await expect(failed).rejects.toBe(failure);
    await expect(next).resolves.toBe('next');
  });

  it('rejects a turn whose result rejects, without holding up the next', async () => {
    const turns = new GuildTurns();
    const failure = new Error('lookup failed');

    const failed = turns.run('guild', Promise.resolve(), () => Promise.reject(failure));
    const next = turns.run('guild', Promise.resolve(), () => 'next');

    await expect(failed).rejects.toBe(failure);
    await expect(next).resolves.toBe('next');
  });
});
