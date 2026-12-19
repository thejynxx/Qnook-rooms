// The Room Durable Object: one per room, the single source of truth for its playback, queue and chat.
import { DurableObject } from 'cloudflare:workers';
import {
  CHAT_BURST,
  CHAT_MAX_LENGTH,
  CHAT_PER_SECOND,
  CLOSE_REMOVED,
  END_TOLERANCE_SECONDS,
  INTENT_BURST,
  INTENTS_PER_SECOND,
  PING_BURST,
  PINGS_PER_SECOND,
  PROTOCOL_VERSION,
  QUEUE_MAX,
  SNAPSHOT_CHAT,
  cleanChatText,
  codePointLength,
  identitySchema,
  initialPlaybackState,
  parseClientMessage,
  parseVideoId,
  positionAt,
  type ErrorCode,
  type Identity,
  type Intent,
  type Member,
  type MemberStatus,
  type PlaybackState,
  type ServerMessage,
} from '@qnook-rooms/protocol';
import { lookupVideo } from './oembed';
import { TokenBucket } from './rate-limit';
import { RoomStore } from './store';

/** Header the Worker uses to pass the checked identity to the room. Never read from browsers directly. */
export const IDENTITY_HEADER = 'x-qnook-identity';

/** Stored on each WebSocket, so it survives hibernation. */
interface Attachment {
  connectionId: string;
  userId: string;
  name: string;
  photo: string | null;
  /** "host" if the ticket says this person owns the room. */
  ticketRole: Identity['role'];
  connectedAt: number;
  status: MemberStatus;
}

/** Rate-limit buckets per connection. Kept in memory only: they reset if the room hibernates. */
interface Limits {
  intents: TokenBucket;
  chat: TokenBucket;
  pings: TokenBucket;
  /** Time of the last "rate_limited" error sent, so floods don't get a reply each. */
  lastWarnedAt: number;
}

class IntentError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/** When several tabs of one person report different statuses, show the most "present" one. */
const STATUS_RANK: Record<MemberStatus, number> = { watching: 3, ad: 2, buffering: 1, idle: 0 };

export class Room extends DurableObject<Env> {
  private readonly store: RoomStore;
  private state: PlaybackState;
  private readonly limits = new WeakMap<WebSocket, Limits>();
  private droppedMessages = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.store = new RoomStore(ctx.storage.sql, (fn) => ctx.storage.transactionSync(fn));
    this.state = this.store.loadState() ?? initialPlaybackState(Date.now());
  }

  // ---------- Connections ----------

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected a WebSocket upgrade', { status: 426 });
    }
    const identity = parseIdentity(request.headers.get(IDENTITY_HEADER));
    if (!identity) return new Response('Missing identity', { status: 401 });
    if (this.store.isBanned(identity.userId)) {
      return new Response('You were removed from this room', { status: 403 });
    }
    // Tickets travel in the connection URL, which can end up in logs: each one works once only.
    if (!this.store.useTicket(identity.ticketId, identity.ticketExpiresAt, Date.now())) {
      return new Response('Ticket already used', { status: 401 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
    const attachment: Attachment = {
      connectionId: crypto.randomUUID(),
      userId: identity.userId,
      name: identity.name,
      photo: identity.photo,
      ticketRole: identity.role,
      connectedAt: Date.now(),
      status: 'idle',
    };
    // Hibernation API: the runtime holds the socket, so an idle room costs no compute.
    // The user ID tag lets the room find all of one person's tabs.
    this.ctx.acceptWebSocket(server, [identity.userId]);
    server.serializeAttachment(attachment);

    // The snapshot already holds everything, so the newcomer is left out of the broadcasts.
    const hostChanged = this.claimHostOnJoin(identity);
    this.send(server, this.snapshot(attachment));
    if (hostChanged) this.broadcast(this.stateMessage(), [server]);
    this.broadcast({ v: PROTOCOL_VERSION, type: 'members', members: this.members() }, [server]);
    return new Response(null, { status: 101, webSocket: client });
  }

  /** The first person in becomes host. The room's owner takes it back if the current host isn't here. */
  private claimHostOnJoin(identity: Identity): boolean {
    const { hostId } = this.state;
    if (hostId === identity.userId) return false;
    const claim = hostId === null || (identity.role === 'host' && !this.isConnected(hostId));
    if (claim) this.commit({ hostId: identity.userId });
    return claim;
  }

  override async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const attachment = readAttachment(ws);
    const message = parseClientMessage(typeof raw === 'string' ? raw : null);
    if (!message || !attachment) {
      this.droppedMessages++;
      if (this.droppedMessages === 1 || this.droppedMessages % 100 === 0) {
        console.warn('Dropped malformed or unknown messages', { total: this.droppedMessages });
      }
      return; // Malformed or unknown: dropped and counted, never fatal.
    }

    const limits = this.limitsFor(ws);
    const now = Date.now();

    if (message.type === 'ping') {
      if (!limits.pings.take(now)) return; // Extra pings are simply not answered.
      this.send(ws, { v: PROTOCOL_VERSION, type: 'pong', clientTime: message.clientTime, serverTime: Date.now() });
      return;
    }

    if (!limits.intents.take(now) || (message.type === 'chat' && !limits.chat.take(now))) {
      if (now - limits.lastWarnedAt >= 1000) {
        limits.lastWarnedAt = now;
        this.sendError(ws, message, 'rate_limited', 'Slow down a little');
      }
      return;
    }

    try {
      await this.handle(ws, attachment, message);
    } catch (error) {
      if (error instanceof IntentError) {
        this.sendError(ws, message, error.code, error.message);
        if (error.code === 'stale') this.send(ws, this.stateMessage());
        return;
      }
      console.error('Intent failed', { type: message.type, error: String(error) });
      this.sendError(ws, message, 'internal', 'Something went wrong on the room server');
    }
  }

  override async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    // 1005 and 1006 are reserved and cannot be sent back.
    ws.close(code === 1005 || code === 1006 ? 1000 : code, 'closing');
    this.broadcastMembers(ws);
  }

  override async webSocketError(ws: WebSocket, error: unknown): Promise<void> {
    console.warn('WebSocket error', { error: String(error) });
    this.broadcastMembers(ws);
  }

  // ---------- Intents ----------

  private async handle(ws: WebSocket, me: Attachment, intent: Intent): Promise<void> {
    switch (intent.type) {
      case 'play': {
        this.requireControl(me);
        this.requireVersion(intent.version);
        this.requireVideo();
        if (this.state.status === 'playing') return;
        this.commit({ status: 'playing', anchorServerTime: Date.now() });
        this.broadcastState();
        return;
      }
      case 'pause': {
        this.requireControl(me);
        this.requireVersion(intent.version);
        this.requireVideo();
        if (this.state.status === 'paused') return;
        const now = Date.now();
        this.commit({ status: 'paused', anchorPosition: positionAt(this.state, now), anchorServerTime: now });
        this.broadcastState();
        return;
      }
      case 'seek': {
        this.requireControl(me);
        this.requireVersion(intent.version);
        this.requireVideo();
        this.commit({ anchorPosition: intent.position, anchorServerTime: Date.now() });
        this.broadcastState();
        return;
      }
      case 'next': {
        this.requireControl(me);
        this.requireVersion(intent.version);
        const item = this.store.shiftQueue();
        if (!item) throw new IntentError('queue_empty', 'The queue is empty');
        this.load(item.videoId, item.title, item.channel, 'playing');
        this.broadcastState();
        this.broadcastQueue();
        return;
      }
      case 'playNow': {
        this.requireControl(me);
        this.requireVersion(intent.version);
        const video = await lookupVideo(intent.videoId);
        if (!video.ok) throw videoError(video.code);
        // The lookup awaited the network, so other intents may have changed the room meanwhile.
        this.requireControl(me);
        this.requireVersion(intent.version);
        this.load(intent.videoId, video.title, video.channel, 'playing');
        this.broadcastState();
        return;
      }
      case 'queueAdd': {
        const videoId = parseVideoId(intent.url);
        if (!videoId) throw new IntentError('bad_link', 'That isn’t a YouTube video link');
        this.requireQueueSpace();
        const video = await lookupVideo(videoId);
        if (!video.ok) throw videoError(video.code);
        this.requireQueueSpace();
        const item = {
          id: crypto.randomUUID(),
          videoId,
          title: video.title,
          channel: video.channel,
          addedBy: { userId: me.userId, name: me.name },
          addedAt: Date.now(),
        };
        // An empty room loads the first video, paused, if this person could have started it anyway.
        if (this.state.videoId === null && this.canControl(me)) {
          this.load(videoId, video.title, video.channel, 'paused');
          this.broadcastState();
          return;
        }
        this.store.appendToQueue(item);
        this.broadcastQueue();
        return;
      }
      case 'queueMove': {
        this.requireControl(me);
        const ids = this.store.queue().map((item) => item.id);
        const from = ids.indexOf(intent.itemId);
        if (from === -1) throw new IntentError('not_found', 'That video is no longer in the queue');
        const to = Math.min(intent.toIndex, ids.length - 1);
        if (from === to) return;
        ids.splice(from, 1);
        ids.splice(to, 0, intent.itemId);
        this.store.reorderQueue(ids);
        this.broadcastQueue();
        return;
      }
      case 'queueRemove': {
        const item = this.store.queue().find((i) => i.id === intent.itemId);
        if (!item) throw new IntentError('not_found', 'That video is no longer in the queue');
        if (!this.canControl(me) && item.addedBy.userId !== me.userId) {
          throw new IntentError('forbidden', 'Only the host can remove videos other people added');
        }
        this.store.removeFromQueue(item.id);
        this.broadcastQueue();
        return;
      }
      case 'chat': {
        const text = cleanChatText(intent.text);
        if (text.length === 0) throw new IntentError('empty', 'Type a message first');
        if (codePointLength(text) > CHAT_MAX_LENGTH) {
          throw new IntentError('too_long', `Messages can be up to ${CHAT_MAX_LENGTH} characters`);
        }
        const message = this.store.addChat(me.userId, me.name, text, Date.now());
        this.broadcast({ v: PROTOCOL_VERSION, type: 'chat', message });
        return;
      }
      case 'setControlMode': {
        this.requireHost(me);
        if (this.state.controlMode === intent.mode) return;
        this.commit({ controlMode: intent.mode });
        this.broadcastState();
        return;
      }
      case 'transferHost': {
        this.requireHost(me);
        if (intent.userId === me.userId) throw new IntentError('invalid', 'You’re already the host');
        if (!this.isConnected(intent.userId)) throw new IntentError('not_found', 'That person isn’t in the room');
        this.commit({ hostId: intent.userId });
        this.broadcastState();
        this.broadcastMembers();
        return;
      }
      case 'removeMember': {
        this.requireHost(me);
        if (intent.userId === me.userId) throw new IntentError('invalid', 'You can’t remove yourself');
        this.store.ban(intent.userId, Date.now());
        const sockets = this.ctx.getWebSockets(intent.userId);
        for (const socket of sockets) socket.close(CLOSE_REMOVED, 'Removed by the host');
        this.broadcastMembers(...sockets);
        return;
      }
      case 'reportStatus': {
        if (intent.status === 'ended') {
          this.handleEnded(intent.version, intent.duration);
          return;
        }
        if (me.status === intent.status) return;
        ws.serializeAttachment({ ...me, status: intent.status } satisfies Attachment);
        this.broadcastMembers();
        return;
      }
    }
  }

  /**
   * A player says the video ended. Moves on only if the room's own clock agrees it is within
   * END_TOLERANCE_SECONDS of the end, so one early or stale report can't skip for everyone.
   * Reports that don't qualify are ignored without an error: they are normal near a change.
   */
  private handleEnded(version: number, duration: number | undefined): void {
    if (version !== this.state.version || this.state.status !== 'playing' || duration === undefined) return;
    const now = Date.now();
    if (positionAt(this.state, now) < duration - END_TOLERANCE_SECONDS) return;
    const item = this.store.shiftQueue();
    if (item) {
      this.load(item.videoId, item.title, item.channel, 'playing');
      this.broadcastQueue();
    } else {
      this.commit({ status: 'paused', anchorPosition: duration, anchorServerTime: now });
    }
    this.broadcastState();
  }

  // ---------- Rules ----------

  private canControl(me: Attachment): boolean {
    return this.state.controlMode === 'everyone' || this.state.hostId === me.userId;
  }

  private requireControl(me: Attachment): void {
    if (!this.canControl(me)) throw new IntentError('forbidden', 'Only the host controls playback right now');
  }

  private requireHost(me: Attachment): void {
    if (this.state.hostId !== me.userId) throw new IntentError('forbidden', 'Only the host can do that');
  }

  private requireVersion(version: number): void {
    if (version !== this.state.version) {
      throw new IntentError('stale', 'The room changed before that arrived; here’s the latest');
    }
  }

  private requireVideo(): void {
    if (this.state.videoId === null) throw new IntentError('nothing_playing', 'Add a video first');
  }

  private requireQueueSpace(): void {
    if (this.store.queueLength() >= QUEUE_MAX) {
      throw new IntentError('queue_full', `The queue holds up to ${QUEUE_MAX} videos`);
    }
  }

  // ---------- State ----------

  /** Applies a change, bumps the version and saves it. */
  private commit(change: Partial<Omit<PlaybackState, 'version'>>): void {
    this.state = { ...this.state, ...change, version: this.state.version + 1 };
    this.store.saveState(this.state);
  }

  private load(videoId: string, title: string | null, channel: string | null, status: PlaybackState['status']): void {
    this.commit({ videoId, title, channel, status, anchorPosition: 0, anchorServerTime: Date.now() });
  }

  private isConnected(userId: string): boolean {
    return this.ctx.getWebSockets(userId).some((ws) => ws.readyState === WebSocket.OPEN);
  }

  private limitsFor(ws: WebSocket): Limits {
    let limits = this.limits.get(ws);
    if (!limits) {
      const now = Date.now();
      limits = {
        intents: new TokenBucket(INTENTS_PER_SECOND, INTENT_BURST, now),
        chat: new TokenBucket(CHAT_PER_SECOND, CHAT_BURST, now),
        pings: new TokenBucket(PINGS_PER_SECOND, PING_BURST, now),
        lastWarnedAt: 0,
      };
      this.limits.set(ws, limits);
    }
    return limits;
  }

  /** Everyone connected, one entry per person, oldest first. Sockets in `leaving` are left out. */
  private members(...leaving: WebSocket[]): Member[] {
    const byUser = new Map<string, Member>();
    for (const ws of this.openSockets(leaving)) {
      const a = readAttachment(ws);
      if (!a) continue;
      const existing = byUser.get(a.userId);
      if (!existing) {
        byUser.set(a.userId, {
          userId: a.userId,
          name: a.name,
          photo: a.photo,
          isHost: a.userId === this.state.hostId,
          status: a.status,
          connections: 1,
          joinedAt: a.connectedAt,
        });
        continue;
      }
      existing.connections++;
      existing.joinedAt = Math.min(existing.joinedAt, a.connectedAt);
      if (STATUS_RANK[a.status] > STATUS_RANK[existing.status]) existing.status = a.status;
    }
    return [...byUser.values()].sort((x, y) => x.joinedAt - y.joinedAt);
  }

  // ---------- Sending ----------

  private snapshot(me: Attachment): ServerMessage {
    return {
      v: PROTOCOL_VERSION,
      type: 'snapshot',
      serverTime: Date.now(),
      self: { userId: me.userId, connectionId: me.connectionId },
      state: this.state,
      queue: this.store.queue(),
      chat: this.store.recentChat(SNAPSHOT_CHAT),
      members: this.members(),
    };
  }

  private stateMessage(): ServerMessage {
    return { v: PROTOCOL_VERSION, type: 'state', serverTime: Date.now(), state: this.state };
  }

  private broadcastState(): void {
    this.broadcast(this.stateMessage());
  }

  private broadcastQueue(): void {
    this.broadcast({ v: PROTOCOL_VERSION, type: 'queue', items: this.store.queue() });
  }

  private broadcastMembers(...leaving: WebSocket[]): void {
    this.broadcast({ v: PROTOCOL_VERSION, type: 'members', members: this.members(...leaving) }, leaving);
  }

  private openSockets(except: readonly WebSocket[] = []): WebSocket[] {
    return this.ctx.getWebSockets().filter((ws) => ws.readyState === WebSocket.OPEN && !except.includes(ws));
  }

  private broadcast(message: ServerMessage, except: readonly WebSocket[] = []): void {
    const text = JSON.stringify(message);
    for (const ws of this.openSockets(except)) this.sendText(ws, text);
  }

  private send(ws: WebSocket, message: ServerMessage): void {
    this.sendText(ws, JSON.stringify(message));
  }

  private sendText(ws: WebSocket, text: string): void {
    try {
      ws.send(text);
    } catch (error) {
      // The socket closed between the check and the send; its close handler updates everyone.
      console.warn('Send failed', { error: String(error) });
    }
  }

  private sendError(ws: WebSocket, intent: Intent, code: ErrorCode, message: string): void {
    this.send(ws, {
      v: PROTOCOL_VERSION,
      type: 'error',
      code,
      message,
      intent: intent.type,
      ...(intent.requestId === undefined ? {} : { requestId: intent.requestId }),
    });
  }
}

function videoError(code: 'unembeddable' | 'video_unavailable'): IntentError {
  return code === 'unembeddable'
    ? new IntentError('unembeddable', 'The owner of this video doesn’t allow it to be played on other sites')
    : new IntentError('video_unavailable', 'That video is private, removed or doesn’t exist');
}

function parseIdentity(header: string | null): Identity | null {
  if (!header) return null;
  try {
    const parsed = identitySchema.safeParse(JSON.parse(header));
    return parsed.success ? parsed.data : null;
  } catch {
    return null; // Only the Worker sets this header, so bad JSON means it wasn't the Worker.
  }
}

function readAttachment(ws: WebSocket): Attachment | null {
  const value: unknown = ws.deserializeAttachment();
  return typeof value === 'object' && value !== null && 'userId' in value ? (value as Attachment) : null;
}
