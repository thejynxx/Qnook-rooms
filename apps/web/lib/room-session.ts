'use client';
// One browser's connection to a room: gets a ticket, opens the WebSocket, feeds the sync controller,
// and keeps a plain view of the room for React to draw. No React in here, so it is easy to follow.
import {
  PROTOCOL_VERSION,
  SyncController,
  parseServerMessage,
  type ChatMessage,
  type ClientMessage,
  type Member,
  type PlaybackState,
  type PlayerPhase,
  type PlayerPort,
  type PlayerSnapshot,
  type QueueItem,
  CLOSE_REMOVED,
  CLOSE_ROOM_DELETED,
} from '@qnook-rooms/protocol';

export type ConnectionStatus = 'connecting' | 'connected' | 'closed' | 'removed' | 'deleted' | 'refused';

export interface Notice {
  id: number;
  text: string;
}

export interface RoomView {
  status: ConnectionStatus;
  /** Why the connection closed or was refused, in plain words. */
  reason: string | null;
  selfId: string | null;
  state: PlaybackState | null;
  members: Member[];
  queue: QueueItem[];
  chat: ChatMessage[];
  /** The newest chat message that was already there on joining: those count as read. */
  chatReadUpTo: number;
  notices: Notice[];
  /** Round trip to the room server, ms, once the clock is synced. */
  rtt: number | null;
}

/** Stands in for the real player until it is ready, so the session can start before YouTube loads. */
export class LazyPlayer implements PlayerPort {
  target: PlayerPort | null = null;
  snapshot(): PlayerSnapshot {
    return this.target?.snapshot() ?? { videoId: null, phase: 'unstarted', time: 0, duration: null };
  }
  load(videoId: string, at: number, play: boolean): void {
    this.target?.load(videoId, at, play);
  }
  seek(seconds: number): void {
    this.target?.seek(seconds);
  }
  play(): void {
    this.target?.play();
  }
  pause(): void {
    this.target?.pause();
  }
}

/** Intents the page sends directly; the session fills in the protocol and playback versions. */
type PageIntent =
  | { type: 'queueAdd'; url: string }
  | { type: 'queueMove'; itemId: string; toIndex: number }
  | { type: 'queueRemove'; itemId: string }
  | { type: 'chat'; text: string }
  | { type: 'playNow'; videoId: string }
  | { type: 'setControlMode'; mode: 'host' | 'everyone' }
  | { type: 'transferHost'; userId: string }
  | { type: 'removeMember'; userId: string };

const TICK_MS = 250;
const MAX_NOTICES = 3;
const NOTICE_MS = 6000;

/** Errors people should hear about. Others ("stale") are handled silently by resyncing. */
const SILENT_ERRORS = new Set(['stale', 'internal']);

export class RoomSession {
  readonly player = new LazyPlayer();
  readonly controller: SyncController;
  private ws: WebSocket | null = null;
  private ticker: ReturnType<typeof setInterval> | null = null;
  private noticeId = 0;
  private closedByUs = false;
  view: RoomView = {
    status: 'connecting',
    reason: null,
    selfId: null,
    state: null,
    members: [],
    queue: [],
    chat: [],
    chatReadUpTo: 0,
    notices: [],
    rtt: null,
  };

  constructor(
    private readonly slug: string,
    /** The local dev token, or null when signed in with Google (the cookie does the work). */
    private readonly token: string | null,
    private readonly roomsUrl: string,
    private readonly onChange: () => void,
  ) {
    this.controller = new SyncController({
      player: this.player,
      send: (message) => this.sendRaw(message),
      onNotice: (text) => this.notice(text),
    });
  }

  async connect(): Promise<void> {
    if (this.closedByUs) return; // A closed session stays closed; the page makes a new one.
    this.update({ status: 'connecting', reason: null });
    let ticket: string;
    try {
      const res = await fetch(`/api/rooms/${this.slug}/ticket`, {
        method: 'POST',
        headers: this.token ? { Authorization: `Bearer ${this.token}` } : {},
        cache: 'no-store',
      });
      if (res.status === 401) return this.update({ status: 'refused', reason: 'Your sign-in expired. Sign in again.' });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        const status = res.status === 404 ? 'deleted' : 'closed';
        return this.update({ status, reason: body.error ?? `The site couldn’t open the room (${res.status}).` });
      }
      ({ ticket } = (await res.json()) as { ticket: string });
    } catch {
      return this.update({ status: 'closed', reason: 'Couldn’t reach the site. Check your connection.' });
    }
    // The page may have closed this session while the ticket was on its way: don't open a stray connection.
    if (this.closedByUs) return;

    const ws = new WebSocket(`${this.roomsUrl}/rooms/${this.slug}?ticket=${encodeURIComponent(ticket)}`);
    this.ws = ws;
    ws.addEventListener('message', (event) => this.onMessage(event.data));
    ws.addEventListener('close', (event) => this.onClose(ws, event.code, event.reason));
    this.ticker ??= setInterval(() => {
      this.controller.tick();
      const rtt = this.controller.clock.rtt;
      if (rtt !== this.view.rtt) this.update({ rtt });
    }, TICK_MS);
  }

  /** Forward player state changes here. */
  onPlayerPhase(phase: PlayerPhase): void {
    this.controller.onPlayerPhase(phase);
  }

  send(intent: PageIntent): void {
    const version = this.view.state?.version ?? 0;
    this.sendRaw({ v: PROTOCOL_VERSION, version, ...intent } as ClientMessage);
  }

  close(): void {
    this.closedByUs = true;
    if (this.ticker) clearInterval(this.ticker);
    this.ticker = null;
    this.ws?.close(1000, 'left');
    this.ws = null;
  }

  private sendRaw(message: ClientMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(message));
  }

  private onMessage(data: unknown): void {
    const message = parseServerMessage(data);
    if (!message) return; // Not from a compatible room server: ignored.
    this.controller.onServerMessage(message);
    switch (message.type) {
      case 'snapshot':
        this.update({
          status: 'connected',
          selfId: message.self.userId,
          state: message.state,
          members: message.members,
          queue: message.queue,
          chat: message.chat,
          chatReadUpTo: Math.max(this.view.chatReadUpTo, message.chat.at(-1)?.id ?? 0),
        });
        return;
      case 'state':
        this.update({ state: message.state });
        return;
      case 'members':
        this.update({ members: message.members });
        return;
      case 'queue':
        this.update({ queue: message.items });
        return;
      case 'chat':
        this.update({ chat: [...this.view.chat, message.message].slice(-200) });
        return;
      case 'error':
        // "forbidden" notices come from the controller, which also undoes the action.
        if (!SILENT_ERRORS.has(message.code) && message.code !== 'forbidden') this.notice(message.message);
        return;
      case 'pong':
        return;
    }
  }

  private onClose(ws: WebSocket, code: number, reason: string): void {
    if (ws !== this.ws || this.closedByUs) return;
    this.ws = null;
    if (code === CLOSE_REMOVED) return this.update({ status: 'removed', reason: 'The host removed you from this room.' });
    if (code === CLOSE_ROOM_DELETED) return this.update({ status: 'deleted', reason: 'The owner deleted this room.' });
    this.update({ status: 'closed', reason: reason || 'The connection to the room closed.' });
  }

  private notice(text: string): void {
    const id = ++this.noticeId;
    this.update({ notices: [...this.view.notices, { id, text }].slice(-MAX_NOTICES) });
    setTimeout(() => this.update({ notices: this.view.notices.filter((n) => n.id !== id) }), NOTICE_MS);
  }

  private update(patch: Partial<RoomView>): void {
    this.view = { ...this.view, ...patch };
    this.onChange();
  }
}
