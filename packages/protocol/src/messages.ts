// Every message between a browser and the room server. JSON, with a protocol version and a type.
import { z } from 'zod';
import { MAX_MEDIA_SECONDS } from './limits';
import { controlModeSchema, playbackStateSchema } from './playback';
import { VIDEO_ID_PATTERN } from './youtube';

/** Sent with every message so old clients and servers can tell each other apart. */
export const PROTOCOL_VERSION = 'qr/1';

/** Largest message either side accepts, in characters. */
export const MAX_MESSAGE_LENGTH = 64 * 1024;

const v = z.literal(PROTOCOL_VERSION);
const ms = z.number().finite().nonnegative();
const seconds = z.number().finite().nonnegative().max(MAX_MEDIA_SECONDS);
const userId = z.string().min(1).max(128);
const itemId = z.string().min(1).max(64);

/**
 * Fields every intent carries. `version` is the playback version the browser last saw: play, pause,
 * seek, next, playNow and "ended" reports are refused as stale when it doesn't match. `requestId`
 * is optional and echoed back in any error, so the browser can tell which action failed.
 */
const intent = { v, version: z.number().int().nonnegative(), requestId: z.string().max(64).optional() };

// ---------- Client to server ----------

/** A clock-sync ping carrying the client's send time (ms since epoch). Not an intent: no version. */
export const pingSchema = z.object({ v, type: z.literal('ping'), clientTime: ms });

export const playSchema = z.object({ ...intent, type: z.literal('play') });
export const pauseSchema = z.object({ ...intent, type: z.literal('pause') });
export const seekSchema = z.object({ ...intent, type: z.literal('seek'), position: seconds });
export const nextSchema = z.object({ ...intent, type: z.literal('next') });
export const playNowSchema = z.object({
  ...intent,
  type: z.literal('playNow'),
  videoId: z.string().regex(VIDEO_ID_PATTERN),
});
/** Add a video by link; the server reads the ID and looks up its title. */
export const queueAddSchema = z.object({ ...intent, type: z.literal('queueAdd'), url: z.string().min(1).max(2048) });
/** Move a queued item to a new index (0 is next up). */
export const queueMoveSchema = z.object({
  ...intent,
  type: z.literal('queueMove'),
  itemId,
  toIndex: z.number().int().nonnegative(),
});
export const queueRemoveSchema = z.object({ ...intent, type: z.literal('queueRemove'), itemId });
/** Raw text, at most 2,000 characters on the wire; the 500-character limit applies after clean-up. */
export const chatSchema = z.object({ ...intent, type: z.literal('chat'), text: z.string().max(2000) });
export const setControlModeSchema = z.object({ ...intent, type: z.literal('setControlMode'), mode: controlModeSchema });
export const transferHostSchema = z.object({ ...intent, type: z.literal('transferHost'), userId });
export const removeMemberSchema = z.object({ ...intent, type: z.literal('removeMember'), userId });
/**
 * What this browser's player is doing. "ended" also needs the video's duration, which only the
 * player knows; the server checks it against the room clock before moving to the next video.
 */
export const reportStatusSchema = z.object({
  ...intent,
  type: z.literal('reportStatus'),
  status: z.enum(['watching', 'buffering', 'ad', 'ended']),
  duration: z.number().finite().positive().max(MAX_MEDIA_SECONDS).optional(),
});

export const clientMessageSchema = z.discriminatedUnion('type', [
  pingSchema,
  playSchema,
  pauseSchema,
  seekSchema,
  nextSchema,
  playNowSchema,
  queueAddSchema,
  queueMoveSchema,
  queueRemoveSchema,
  chatSchema,
  setControlModeSchema,
  transferHostSchema,
  removeMemberSchema,
  reportStatusSchema,
]);

export type ClientMessage = z.infer<typeof clientMessageSchema>;
export type Intent = Exclude<ClientMessage, { type: 'ping' }>;
export type IntentType = Intent['type'];
export type Ping = z.infer<typeof pingSchema>;

// ---------- Shared shapes ----------

export const queueItemSchema = z.object({
  id: itemId,
  videoId: z.string().regex(VIDEO_ID_PATTERN),
  title: z.string().nullable(),
  channel: z.string().nullable(),
  addedBy: z.object({ userId, name: z.string() }),
  addedAt: ms,
});
export type QueueItem = z.infer<typeof queueItemSchema>;

export const chatMessageSchema = z.object({
  id: z.number().int().positive(),
  userId,
  name: z.string(),
  text: z.string(),
  sentAt: ms,
});
export type ChatMessage = z.infer<typeof chatMessageSchema>;

/** "idle" until the member taps Join playback and their player reports in. */
export const memberStatusSchema = z.enum(['idle', 'watching', 'buffering', 'ad']);
export type MemberStatus = z.infer<typeof memberStatusSchema>;

export const memberSchema = z.object({
  userId,
  name: z.string(),
  photo: z.string().nullable(),
  isHost: z.boolean(),
  status: memberStatusSchema,
  /** Open tabs or devices for this person. */
  connections: z.number().int().positive(),
  joinedAt: ms,
});
export type Member = z.infer<typeof memberSchema>;

export const errorCodeSchema = z.enum([
  'invalid', // The intent was well-formed but its values don't make sense here.
  'stale', // The browser acted on an old version; a fresh state follows.
  'forbidden', // Not allowed with the current role or control mode.
  'rate_limited',
  'nothing_playing',
  'queue_empty',
  'queue_full',
  'not_found', // No such queue item or member.
  'bad_link', // Not a YouTube video link.
  'video_unavailable', // Removed, private or never existed.
  'unembeddable', // The owner turned off playback on other sites.
  'empty', // Chat text was empty after clean-up.
  'too_long',
  'internal',
]);
export type ErrorCode = z.infer<typeof errorCodeSchema>;

// ---------- Server to client ----------

export const pongSchema = z.object({ v, type: z.literal('pong'), clientTime: ms, serverTime: ms });

/** Everything a browser needs, sent on connect and reconnect. */
export const snapshotSchema = z.object({
  v,
  type: z.literal('snapshot'),
  serverTime: ms,
  self: z.object({ userId, connectionId: z.string() }),
  state: playbackStateSchema,
  queue: z.array(queueItemSchema),
  chat: z.array(chatMessageSchema),
  members: z.array(memberSchema),
});

/** The full playback state after every change. */
export const stateMessageSchema = z.object({ v, type: z.literal('state'), serverTime: ms, state: playbackStateSchema });
export const queueMessageSchema = z.object({ v, type: z.literal('queue'), items: z.array(queueItemSchema) });
export const chatMessageMessageSchema = z.object({ v, type: z.literal('chat'), message: chatMessageSchema });
export const membersMessageSchema = z.object({ v, type: z.literal('members'), members: z.array(memberSchema) });
export const errorMessageSchema = z.object({
  v,
  type: z.literal('error'),
  code: errorCodeSchema,
  message: z.string(),
  intent: z.string().optional(),
  requestId: z.string().optional(),
});

export const serverMessageSchema = z.discriminatedUnion('type', [
  pongSchema,
  snapshotSchema,
  stateMessageSchema,
  queueMessageSchema,
  chatMessageMessageSchema,
  membersMessageSchema,
  errorMessageSchema,
]);

export type Pong = z.infer<typeof pongSchema>;
export type Snapshot = z.infer<typeof snapshotSchema>;
export type ServerMessage = z.infer<typeof serverMessageSchema>;

/** WebSocket close codes the room server uses beyond the standard ones. */
export const CLOSE_REMOVED = 4003;
/** The owner deleted the room. */
export const CLOSE_ROOM_DELETED = 4004;

function parseJson(raw: unknown): unknown {
  if (typeof raw !== 'string' || raw.length > MAX_MESSAGE_LENGTH) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined; // Not JSON: treated the same as any other malformed message.
  }
}

/** Parses raw WebSocket text into a client message, or null if it is not valid JSON or not a known message. */
export function parseClientMessage(raw: unknown): ClientMessage | null {
  const result = clientMessageSchema.safeParse(parseJson(raw));
  return result.success ? result.data : null;
}

/** Parses raw WebSocket text into a server message, or null. */
export function parseServerMessage(raw: unknown): ServerMessage | null {
  const result = serverMessageSchema.safeParse(parseJson(raw));
  return result.success ? result.data : null;
}
