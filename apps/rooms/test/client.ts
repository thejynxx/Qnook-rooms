// A small test client: signs a ticket, connects, and queues incoming messages for assertions.
import { exports } from 'cloudflare:workers';
import { SignJWT } from 'jose';
import {
  PROTOCOL_VERSION,
  parseServerMessage,
  type ClientMessage,
  type PlaybackState,
  type ServerMessage,
} from '@qnook-rooms/protocol';
import { TEST_SECRET } from './fixtures';

type Of<T extends ServerMessage['type']> = Extract<ServerMessage, { type: T }>;

export interface TicketOptions {
  userId: string;
  name?: string;
  role?: 'host' | 'member';
  room: string;
  /** Lifetime in seconds; defaults to 60. */
  ttl?: number;
  /** Seconds to shift iat and exp by, e.g. -120 for an expired ticket. */
  shift?: number;
  secret?: string;
  picture?: string | null;
  /** Ticket ID; random unless given, so a test can reuse one. */
  jti?: string;
}

export async function makeTicket(o: TicketOptions): Promise<string> {
  const now = Math.floor(Date.now() / 1000) + (o.shift ?? 0);
  return new SignJWT({ name: o.name ?? o.userId, role: o.role ?? 'member', room: o.room, picture: o.picture ?? null })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(o.userId)
    .setJti(o.jti ?? crypto.randomUUID())
    .setIssuedAt(now)
    .setExpirationTime(now + (o.ttl ?? 60))
    .sign(new TextEncoder().encode(o.secret ?? TEST_SECRET));
}

export function roomUrl(slug: string, ticket?: string): string {
  return `http://rooms.test/rooms/${slug}${ticket === undefined ? '' : `?ticket=${encodeURIComponent(ticket)}`}`;
}

export function upgrade(url: string, headers: Record<string, string> = {}): Promise<Response> {
  return exports.default.fetch(url, { headers: { Upgrade: 'websocket', ...headers } });
}

export class TestClient {
  private readonly inbox: ServerMessage[] = [];
  private waiter: (() => void) | null = null;
  closed: { code: number; reason: string } | null = null;
  /** Latest playback version seen, so intents can carry it. */
  version = 0;
  state: PlaybackState | null = null;
  /** The snapshot received on connect. */
  snapshot: Of<'snapshot'> | null = null;

  private constructor(
    readonly ws: WebSocket,
    readonly userId: string,
  ) {
    ws.addEventListener('message', (event) => {
      const message = parseServerMessage(typeof event.data === 'string' ? event.data : null);
      if (!message) throw new Error(`Server sent an invalid message: ${String(event.data)}`);
      if (message.type === 'snapshot' || message.type === 'state') {
        this.state = message.state;
        this.version = message.state.version;
      }
      this.inbox.push(message);
      this.waiter?.();
    });
    ws.addEventListener('close', (event) => {
      this.closed = { code: event.code, reason: event.reason };
      this.waiter?.();
    });
  }

  static async connect(room: string, userId: string, options: Partial<TicketOptions> = {}): Promise<TestClient> {
    const ticket = await makeTicket({ room, userId, ...options });
    const res = await upgrade(roomUrl(room, ticket));
    if (res.status !== 101 || !res.webSocket) throw new Error(`Connect failed: ${res.status} ${await res.text()}`);
    res.webSocket.accept();
    const client = new TestClient(res.webSocket, userId);
    client.snapshot = await client.next('snapshot');
    return client;
  }

  /** Sends an intent with the latest version filled in unless given. */
  send(message: Record<string, unknown> & { type: ClientMessage['type'] }): void {
    this.ws.send(JSON.stringify({ v: PROTOCOL_VERSION, version: this.version, ...message }));
  }

  sendRaw(text: string): void {
    this.ws.send(text);
  }

  /** Waits for the next message of a type, discarding others before it. */
  async next<T extends ServerMessage['type']>(type: T, timeoutMs = 2000): Promise<Of<T>> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const index = this.inbox.findIndex((m) => m.type === type);
      if (index !== -1) {
        const [found] = this.inbox.splice(0, index + 1).slice(-1);
        return found as Of<T>;
      }
      if (this.closed) throw new Error(`Closed (${this.closed.code}) while waiting for ${type}`);
      const left = deadline - Date.now();
      if (left <= 0) throw new Error(`No ${type} message within ${timeoutMs} ms`);
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, left);
        this.waiter = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      this.waiter = null;
    }
  }

  /** Sends an intent and returns the error it should cause. */
  async expectError(message: Parameters<TestClient['send']>[0]) {
    this.send(message);
    return this.next('error');
  }

  /** Waits until the socket closes. */
  async closedWith(timeoutMs = 2000): Promise<{ code: number; reason: string }> {
    const deadline = Date.now() + timeoutMs;
    while (!this.closed) {
      if (Date.now() > deadline) throw new Error('Socket did not close');
      await new Promise((r) => setTimeout(r, 10));
    }
    return this.closed;
  }

  /** Messages received and not yet consumed by next(). */
  pending(): ServerMessage[] {
    return [...this.inbox];
  }

  /** Lets in-flight messages arrive, then returns and clears whatever came in. */
  async drain(ms = 50): Promise<ServerMessage[]> {
    await new Promise((r) => setTimeout(r, ms));
    return this.inbox.splice(0);
  }

  close(): void {
    if (!this.closed) this.ws.close(1000, 'done');
  }
}

/** A fresh 10-character room slug per test, so rooms don't share state. */
export function newRoom(): string {
  return crypto.randomUUID().replace(/-/g, '').slice(0, 10);
}
