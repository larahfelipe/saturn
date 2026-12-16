import { once } from 'node:events';
import type { Server } from 'node:http';
import { connect } from 'node:net';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { MetricsServer } from '../../../../src/infrastructure/metrics/MetricsServer.ts';
import type { MetricsSource } from '../../../../src/infrastructure/metrics/MetricsServer.ts';
import { RecordingLogger } from '../../../fixtures/fakes.ts';

const CONTENT_TYPE = 'text/plain; version=0.0.4; charset=utf-8';

const SERVERS = vi.hoisted(() => [] as Server[]);

vi.mock(import('node:http'), async (importOriginal) => {
  const http = await importOriginal();
  const createServer: typeof http.createServer = (...args: unknown[]) => {
    const server = (http.createServer as (...args: unknown[]) => Server)(...args);
    SERVERS.push(server);
    return server;
  };
  return { ...http, createServer };
});

class StaticSource implements MetricsSource {
  readonly contentType = CONTENT_TYPE;
  failWith: Error | undefined;

  render(): Promise<string> {
    return this.failWith === undefined
      ? Promise.resolve('saturn_active_players 0\n')
      : Promise.reject(this.failWith);
  }
}

/** Sends a request exactly as written, which `fetch` would normalize. */
async function rawRequest(port: number, request: string): Promise<string> {
  const socket = connect(port, '127.0.0.1');
  await once(socket, 'connect');
  socket.end(request);
  const chunks: Buffer[] = [];
  for await (const chunk of socket) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('latin1');
}

describe(MetricsServer, () => {
  let logger: RecordingLogger;
  let source: StaticSource;
  let server: MetricsServer;
  let base: string;
  let healthy: boolean;

  async function start(): Promise<void> {
    logger = new RecordingLogger();
    source = new StaticSource();
    healthy = true;
    server = new MetricsServer({ healthy: () => healthy, logger, source });
    const { port } = await server.listen(0);
    base = `http://127.0.0.1:${port}`;
  }

  afterEach(async () => {
    await server.close();
  });

  it('serves the metrics', async () => {
    await start();

    const response = await fetch(`${base}/metrics`);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe(CONTENT_TYPE);
    await expect(response.text()).resolves.toBe('saturn_active_players 0\n');
    expect(logger.contextOf('info', 'metrics endpoint listening')).toEqual({
      port: Number(new URL(base).port),
    });
  });

  it('ignores the query string and answers HEAD', async () => {
    await start();

    await expect(fetch(`${base}/metrics?name[]=saturn_active_players`)).resolves.toHaveProperty(
      'status',
      200,
    );
    const head = await fetch(`${base}/metrics`, { method: 'HEAD' });
    expect(head.status).toBe(200);
    await expect(head.text()).resolves.toBe('');
  });

  it('rejects other paths and methods', async () => {
    await start();

    await expect(fetch(`${base}/`)).resolves.toHaveProperty('status', 404);
    await expect(fetch(`${base}/metrics/extra`)).resolves.toHaveProperty('status', 404);
    await expect(fetch(`${base}/health`)).resolves.toHaveProperty('status', 404);
    for (const path of ['/metrics', '/healthz']) {
      const post = await fetch(`${base}${path}`, { method: 'POST' });
      expect(post.status).toBe(405);
      expect(post.headers.get('allow')).toBe('GET, HEAD');
    }
  });

  it('rejects request targets that are not URLs and keeps serving', async () => {
    await start();
    const port = Number(new URL(base).port);

    for (const target of ['//', '//[', '//example.com:99999/metrics']) {
      const response = await rawRequest(
        port,
        `GET ${target} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`,
      );

      expect(response).toMatch(/^HTTP\/1\.1 400 Bad Request\r\n/u);
      expect(response).toContain('\r\nBad Request\n');
    }
    await expect(fetch(`${base}/healthz`)).resolves.toHaveProperty('status', 200);
    expect(logger.entries).toHaveLength(1);
  });

  it('answers 500 and keeps serving when a request handler throws', async () => {
    await start();
    const failure = new Error('health check broke');
    const throwing = new MetricsServer({
      healthy: () => {
        throw failure;
      },
      logger,
      source,
    });
    const { port } = await throwing.listen(0);

    try {
      const response = await fetch(`http://127.0.0.1:${port}/healthz`);

      expect(response.status).toBe(500);
      await expect(response.text()).resolves.toBe('Internal Server Error\n');
      expect(logger.contextOf('error', 'metrics request failed')).toEqual({ err: failure });
      await expect(fetch(`http://127.0.0.1:${port}/metrics`)).resolves.toHaveProperty(
        'status',
        200,
      );
    } finally {
      await throwing.close();
    }
  });

  it('logs server errors once listening instead of crashing', async () => {
    await start();
    const failure = Object.assign(new Error('accept EMFILE'), { code: 'EMFILE' });

    SERVERS.at(-1)?.emit('error', failure);

    expect(logger.contextOf('error', 'metrics endpoint failed')).toEqual({ err: failure });
    await expect(fetch(`${base}/healthz`)).resolves.toHaveProperty('status', 200);
  });

  it('drops a client that does not finish its headers within 5 s', async () => {
    await start();
    const socket = connect(Number(new URL(base).port), '127.0.0.1');
    await once(socket, 'connect');
    const startedAt = performance.now();
    socket.write('GET /metrics HTTP/1.1\r\nHost: x\r\n');

    const chunks: Buffer[] = [];
    for await (const chunk of socket) chunks.push(chunk as Buffer);

    const elapsedMs = performance.now() - startedAt;
    expect(Buffer.concat(chunks).toString('latin1')).toMatch(/^HTTP\/1\.1 408 /u);
    expect(elapsedMs).toBeGreaterThanOrEqual(4900);
    expect(elapsedMs).toBeLessThan(8000);
  }, 10_000);

  it('refuses connections beyond 32 at once and accepts them again after', async () => {
    await start();
    const port = Number(new URL(base).port);
    const open = await Promise.all(
      Array.from({ length: 32 }, async () => {
        const socket = connect(port, '127.0.0.1');
        await once(socket, 'connect');
        return socket;
      }),
    );

    try {
      const refused = connect(port, '127.0.0.1');
      refused.on('error', () => undefined);
      await once(refused, 'close');
      expect(refused.bytesRead).toBe(0);
    } finally {
      for (const socket of open) socket.destroy();
    }
    await vi.waitFor(async () => {
      await expect(fetch(`${base}/healthz`)).resolves.toHaveProperty('status', 200);
    });
  });

  it('says whether the bot is healthy, as it is at each request', async () => {
    await start();

    const up = await fetch(`${base}/healthz`);
    healthy = false;
    const down = await fetch(`${base}/healthz`);
    const head = await fetch(`${base}/healthz`, { method: 'HEAD' });

    expect(up.status).toBe(200);
    await expect(up.text()).resolves.toBe('OK\n');
    expect(down.status).toBe(503);
    await expect(down.text()).resolves.toBe('Service Unavailable\n');
    expect(head.status).toBe(503);
    expect(logger.entries).toHaveLength(1);
  });

  it('reports collection failures', async () => {
    await start();
    source.failWith = new Error('collector broke');

    const response = await fetch(`${base}/metrics`);

    expect(response.status).toBe(500);
    await expect(response.text()).resolves.toBe('Internal Server Error\n');
    expect(logger.contextOf('error', 'metrics collection failed')).toEqual({
      err: source.failWith,
    });
  });

  it('drops in-flight scrapes and stops listening when closed', async () => {
    await start();
    const { promise: rendering, resolve: rendered } = Promise.withResolvers<undefined>();
    source.render = () => {
      rendered(undefined);
      return new Promise<string>(() => undefined);
    };

    const scrape = fetch(`${base}/metrics`);
    await rendering;
    await server.close();

    await expect(scrape).rejects.toThrow('fetch failed');
    await expect(fetch(`${base}/metrics`)).rejects.toThrow('fetch failed');
  });

  it('fails to listen on a port that is in use', async () => {
    await start();
    const other = new MetricsServer({ healthy: () => true, logger, source });

    await expect(other.listen(Number(new URL(base).port))).rejects.toMatchObject({
      code: 'EADDRINUSE',
    });
    await other.close();
  });

  it('can be closed before it listens', async () => {
    logger = new RecordingLogger();
    server = new MetricsServer({ healthy: () => true, logger, source: new StaticSource() });

    await expect(server.close()).resolves.toBeUndefined();
  });
});
