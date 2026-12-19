import 'server-only';
import { and, desc, eq, gt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { roomMembers, rooms, users, type Visibility } from '@/db/schema';
import type { Db } from './db';

// Room records: who owns a room, who has been in it, and what it's called. Plain functions that take
// the database, so they are tested directly against Postgres (lib/rooms.test.ts).

export const newRoomSchema = z.object({
  name: z.string().trim().min(1, 'Give the room a name').max(60, 'Room names can be up to 60 characters'),
  visibility: z.enum(['link', 'public']).default('link'),
});

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** 10 characters from 64 symbols: 60 bits of randomness, so links can't be guessed. */
export function newSlug(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => ALPHABET[b % 64]).join('');
}

export interface RoomSummary {
  slug: string;
  name: string;
  visibility: Visibility;
  ownerName: string;
  isOwner: boolean;
  lastActiveAt: string;
}

export async function createRoom(
  db: Db,
  ownerId: string,
  input: { name: string; visibility: Visibility },
): Promise<{ slug: string }> {
  // A clash in 2^60 is unlikely, but cheap to retry.
  for (let attempt = 0; attempt < 3; attempt++) {
    const slug = newSlug();
    const created = await db.transaction(async (tx) => {
      const [room] = await tx
        .insert(rooms)
        .values({ slug, name: input.name, ownerId, visibility: input.visibility })
        .onConflictDoNothing({ target: rooms.slug })
        .returning({ id: rooms.id });
      if (!room) return false;
      await tx.insert(roomMembers).values({ roomId: room.id, userId: ownerId, role: 'host' });
      return true;
    });
    if (created) return { slug };
  }
  throw new Error('Could not pick a unique room link');
}

export async function getRoom(db: Db, slug: string) {
  const [row] = await db
    .select({ id: rooms.id, slug: rooms.slug, name: rooms.name, visibility: rooms.visibility, ownerId: rooms.ownerId, ownerName: users.name })
    .from(rooms)
    .innerJoin(users, eq(users.id, rooms.ownerId))
    .where(eq(rooms.slug, slug));
  return row ?? null;
}

/**
 * Records that a person is entering a room (for "My rooms") and marks the room active.
 * Returns their role: "host" for the owner, "member" for everyone else.
 */
export async function enterRoom(db: Db, room: { id: string; ownerId: string }, userId: string): Promise<'host' | 'member'> {
  const role = room.ownerId === userId ? 'host' : 'member';
  await db.insert(roomMembers).values({ roomId: room.id, userId, role }).onConflictDoNothing();
  await db.update(rooms).set({ lastActiveAt: sql`now()` }).where(eq(rooms.id, room.id));
  return role;
}

/** Rooms this person created or has been in, most recently active first. */
export async function listMyRooms(db: Db, userId: string, limit = 50): Promise<RoomSummary[]> {
  const rows = await db
    .select({
      slug: rooms.slug,
      name: rooms.name,
      visibility: rooms.visibility,
      ownerId: rooms.ownerId,
      ownerName: users.name,
      lastActiveAt: rooms.lastActiveAt,
    })
    .from(roomMembers)
    .innerJoin(rooms, eq(rooms.id, roomMembers.roomId))
    .innerJoin(users, eq(users.id, rooms.ownerId))
    .where(eq(roomMembers.userId, userId))
    .orderBy(desc(rooms.lastActiveAt))
    .limit(limit);
  return rows.map((r) => ({
    slug: r.slug,
    name: r.name,
    visibility: r.visibility,
    ownerName: r.ownerName ?? 'Someone',
    isOwner: r.ownerId === userId,
    lastActiveAt: r.lastActiveAt.toISOString(),
  }));
}

/** Public rooms used in the last day, for anyone signed in to find. */
export async function listPublicRooms(db: Db, viewerId: string, limit = 20): Promise<RoomSummary[]> {
  const rows = await db
    .select({
      slug: rooms.slug,
      name: rooms.name,
      ownerId: rooms.ownerId,
      ownerName: users.name,
      lastActiveAt: rooms.lastActiveAt,
    })
    .from(rooms)
    .innerJoin(users, eq(users.id, rooms.ownerId))
    .where(and(eq(rooms.visibility, 'public'), gt(rooms.lastActiveAt, sql`now() - interval '1 day'`)))
    .orderBy(desc(rooms.lastActiveAt))
    .limit(limit);
  return rows.map((r) => ({
    slug: r.slug,
    name: r.name,
    visibility: 'public' as const,
    ownerName: r.ownerName ?? 'Someone',
    isOwner: r.ownerId === viewerId,
    lastActiveAt: r.lastActiveAt.toISOString(),
  }));
}

/** Deletes a room record and its member list. Only the owner may. Returns false if not theirs or gone. */
export async function deleteRoom(db: Db, slug: string, userId: string): Promise<boolean> {
  const deleted = await db
    .delete(rooms)
    .where(and(eq(rooms.slug, slug), eq(rooms.ownerId, userId)))
    .returning({ id: rooms.id });
  return deleted.length > 0;
}
