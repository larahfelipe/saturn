import { once } from 'node:events';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { Logger } from '../../application/ports/Logger.ts';

export interface MetricsServerOptions {
  /** Whether the bot can serve members; `GET /healthz` answers 200 if so, else 503. */
  readonly healthy: () => boolean;
  readonly logger: Logger;
  readonly source: MetricsSource;
}

export interface MetricsSource {
  readonly contentType: string;
  render(): Promise<string>;
}

/**
 * Prometheus and the container health check send a few small requests; tight
 * limits keep slow or abusive clients from taking file descriptors and memory
 * the bot needs for Discord. Node enforces the timeouts only when it checks
 * connections, every 30 s by default.
 */
const MAX_CONNECTIONS = 32;
const HEADERS_TIMEOUT_MS = 5000;
const REQUEST_TIMEOUT_MS = 10_000;
const CONNECTIONS_CHECKING_INTERVAL_MS = 1000;

export class MetricsServer {
  readonly #healthy: () => boolean;
  readonly #logger: Logger;
  readonly #server: Server;
  readonly #source: MetricsSource;

  constructor(options: MetricsServerOptions) {
    this.#healthy = options.healthy;
    this.#source = options.source;
    this.#logger = options.logger;
    this.#server = createServer(
      {
        connectionsCheckingInterval: CONNECTIONS_CHECKING_INTERVAL_MS,
        headersTimeout: HEADERS_TIMEOUT_MS,
        requestTimeout: REQUEST_TIMEOUT_MS,
      },
      (request, response) => {
        this.#handle(request, response).catch((error: unknown) => {
          this.#logger.error({ err: error }, 'metrics request failed');
          if (response.headersSent) response.destroy();
          else sendText(response, 500, 'Internal Server Error');
        });
      },
    );
    this.#server.maxConnections = MAX_CONNECTIONS;
  }

  async close(): Promise<void> {
    if (!this.#server.listening) return;
    const closed = once(this.#server, 'close');
    this.#server.close();
    this.#server.closeAllConnections();
    await closed;
  }

  async listen(port: number): Promise<AddressInfo> {
    this.#server.listen(port);
    await once(this.#server, 'listening');
    this.#server.on('error', (error) => {
      this.#logger.error({ err: error }, 'metrics endpoint failed');
    });
    const address = this.#server.address() as AddressInfo;
    this.#logger.info({ port: address.port }, 'metrics endpoint listening');
    return address;
  }

  async #handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const path = URL.parse(request.url ?? '/', 'http://localhost')?.pathname;
    if (path === undefined) {
      sendText(response, 400, 'Bad Request');
      return;
    }
    if (path !== '/metrics' && path !== '/healthz') {
      sendText(response, 404, 'Not Found');
      return;
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      sendText(response, 405, 'Method Not Allowed', { Allow: 'GET, HEAD' });
      return;
    }
    if (path === '/healthz') {
      if (this.#healthy()) sendText(response, 200, 'OK');
      else sendText(response, 503, 'Service Unavailable');
      return;
    }
    try {
      const body = await this.#source.render();
      response.writeHead(200, { 'Content-Type': this.#source.contentType }).end(body);
    } catch (error) {
      this.#logger.error({ err: error }, 'metrics collection failed');
      sendText(response, 500, 'Internal Server Error');
    }
  }
}

function sendText(
  response: ServerResponse,
  status: number,
  text: string,
  headers: Readonly<Record<string, string>> = {},
): void {
  response.writeHead(status, { ...headers, 'Content-Type': 'text/plain' }).end(`${text}\n`);
}
