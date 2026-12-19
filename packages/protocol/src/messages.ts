import { z } from 'zod';

/** Sent with every message so old clients and servers can tell each other apart. */
export const PROTOCOL_VERSION = 'qr/1';

/** Client to server: a clock-sync ping carrying the client's send time (ms since epoch). */
export const pingSchema = z.object({
  v: z.literal(PROTOCOL_VERSION),
  type: z.literal('ping'),
  clientTime: z.number().finite().nonnegative(),
});

/** Server to client: the ping's client time echoed back with the server's time. */
export const pongSchema = z.object({
  v: z.literal(PROTOCOL_VERSION),
  type: z.literal('pong'),
  clientTime: z.number().finite().nonnegative(),
  serverTime: z.number().finite().nonnegative(),
});

export type Ping = z.infer<typeof pingSchema>;
export type Pong = z.infer<typeof pongSchema>;

export const clientMessageSchema = z.discriminatedUnion('type', [pingSchema]);
export const serverMessageSchema = z.discriminatedUnion('type', [pongSchema]);

export type ClientMessage = z.infer<typeof clientMessageSchema>;
export type ServerMessage = z.infer<typeof serverMessageSchema>;

/** Parses raw WebSocket text into a client message, or null if it is not valid JSON or not a known message. */
export function parseClientMessage(raw: unknown): ClientMessage | null {
  if (typeof raw !== 'string' || raw.length > 64 * 1024) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  const result = clientMessageSchema.safeParse(data);
  return result.success ? result.data : null;
}

/** Parses raw WebSocket text into a server message, or null. */
export function parseServerMessage(raw: unknown): ServerMessage | null {
  if (typeof raw !== 'string') return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  const result = serverMessageSchema.safeParse(data);
  return result.success ? result.data : null;
}
