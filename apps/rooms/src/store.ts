// The room's lasting data, in the Durable Object's own SQLite database.
import {
  CHAT_HISTORY,
  playbackStateSchema,
  type ChatMessage,
  type PlaybackState,
  type QueueItem,
} from '@qnook-rooms/protocol';

type QueueRow = {
  id: string;
  video_id: string;
  title: string | null;
  channel: string | null;
  added_by: string;
  added_by_name: string;
  added_at: number;
};

type ChatRow = { id: number; user_id: string; name: string; text: string; sent_at: number };

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS queue (
    id TEXT PRIMARY KEY,
    position INTEGER NOT NULL,
    video_id TEXT NOT NULL,
    title TEXT,
    channel TEXT,
    added_by TEXT NOT NULL,
    added_by_name TEXT NOT NULL,
    added_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS chat (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    text TEXT NOT NULL,
    sent_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS banned (user_id TEXT PRIMARY KEY, banned_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS used_tickets (id TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);
`;

export class RoomStore {
  constructor(
    private readonly sql: SqlStorage,
    private readonly transaction: <T>(fn: () => T) => T,
  ) {
    this.sql.exec(SCHEMA);
  }

  loadState(): PlaybackState | null {
    const row = this.sql.exec<{ value: string }>(`SELECT value FROM meta WHERE key = 'state'`).toArray()[0];
    if (!row) return null;
    const parsed = playbackStateSchema.safeParse(JSON.parse(row.value));
    if (!parsed.success) {
      // Only this code writes the row, so a mismatch means a bug or an incompatible change.
      throw new Error(`Stored playback state is invalid: ${parsed.error.message}`);
    }
    return parsed.data;
  }

  saveState(state: PlaybackState): void {
    this.sql.exec(
      `INSERT INTO meta (key, value) VALUES ('state', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      JSON.stringify(state),
    );
  }

  queue(): QueueItem[] {
    return this.sql
      .exec<QueueRow>(
        `SELECT id, video_id, title, channel, added_by, added_by_name, added_at FROM queue ORDER BY position`,
      )
      .toArray()
      .map((r) => ({
        id: r.id,
        videoId: r.video_id,
        title: r.title,
        channel: r.channel,
        addedBy: { userId: r.added_by, name: r.added_by_name },
        addedAt: r.added_at,
      }));
  }

  queueLength(): number {
    return this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM queue`).one().n;
  }

  appendToQueue(item: QueueItem): void {
    this.sql.exec(
      `INSERT INTO queue (id, position, video_id, title, channel, added_by, added_by_name, added_at)
       VALUES (?, (SELECT COALESCE(MAX(position), -1) + 1 FROM queue), ?, ?, ?, ?, ?, ?)`,
      item.id,
      item.videoId,
      item.title,
      item.channel,
      item.addedBy.userId,
      item.addedBy.name,
      item.addedAt,
    );
  }

  /** Rewrites the whole queue order. The queue is at most 100 rows, so this stays cheap. */
  reorderQueue(ids: readonly string[]): void {
    this.transaction(() => {
      ids.forEach((id, position) => this.sql.exec(`UPDATE queue SET position = ? WHERE id = ?`, position, id));
    });
  }

  removeFromQueue(id: string): void {
    this.sql.exec(`DELETE FROM queue WHERE id = ?`, id);
  }

  /** Removes and returns the next item, or null when the queue is empty. */
  shiftQueue(): QueueItem | null {
    const first = this.queue()[0];
    if (!first) return null;
    this.removeFromQueue(first.id);
    return first;
  }

  /** Stores a chat message, trims history to the newest CHAT_HISTORY, and returns it with its ID. */
  addChat(userId: string, name: string, text: string, sentAt: number): ChatMessage {
    return this.transaction(() => {
      const { id } = this.sql
        .exec<{ id: number }>(
          `INSERT INTO chat (user_id, name, text, sent_at) VALUES (?, ?, ?, ?) RETURNING id`,
          userId,
          name,
          text,
          sentAt,
        )
        .one();
      this.sql.exec(`DELETE FROM chat WHERE id <= ?`, id - CHAT_HISTORY);
      return { id, userId, name, text, sentAt };
    });
  }

  recentChat(limit: number): ChatMessage[] {
    return this.sql
      .exec<ChatRow>(`SELECT id, user_id, name, text, sent_at FROM chat ORDER BY id DESC LIMIT ?`, limit)
      .toArray()
      .reverse()
      .map((r) => ({ id: r.id, userId: r.user_id, name: r.name, text: r.text, sentAt: r.sent_at }));
  }

  chatCount(): number {
    return this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM chat`).one().n;
  }

  ban(userId: string, at: number): void {
    this.sql.exec(`INSERT OR REPLACE INTO banned (user_id, banned_at) VALUES (?, ?)`, userId, at);
  }

  /**
   * Records a ticket as used. Returns false if it was used before. Entries are kept until the ticket
   * would have expired anyway (plus a minute of clock tolerance), then deleted.
   */
  useTicket(id: string, expiresAtSeconds: number, nowMs: number): boolean {
    return this.transaction(() => {
      this.sql.exec(`DELETE FROM used_tickets WHERE expires_at < ?`, Math.floor(nowMs / 1000) - 60);
      if (this.sql.exec(`SELECT 1 FROM used_tickets WHERE id = ?`, id).toArray().length > 0) return false;
      this.sql.exec(`INSERT INTO used_tickets (id, expires_at) VALUES (?, ?)`, id, expiresAtSeconds);
      return true;
    });
  }

  isBanned(userId: string): boolean {
    return this.sql.exec(`SELECT 1 FROM banned WHERE user_id = ?`, userId).toArray().length > 0;
  }
}
