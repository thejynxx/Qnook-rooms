import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { roomMembers, rooms, users } from '@/db/schema';
import type { Db } from '@/lib/db';
import { createRoom, deleteRoom, enterRoom, getRoom, listMyRooms, listPublicRooms, newRoomSchema } from './rooms';
import { MIGRATIONS, TEST_DATABASE_URL, freshDb } from '../test/db';
import { migrate } from '../scripts/migrate-lib.mjs';

const run = TEST_DATABASE_URL ? describe : describe.skip;
if (!TEST_DATABASE_URL) console.warn('Skipping database tests: set TEST_DATABASE_URL to a throwaway Postgres to run them.');

run('room records (Postgres)', () => {
  let db: Db;
  let pool: pg.Pool;

  beforeAll(async () => {
    ({ db, pool } = await freshDb());
    await db.insert(users).values([
      { id: 'ana', name: 'Ana', email: 'ana@example.com' },
      { id: 'ben', name: 'Ben' },
      { id: 'cy', name: 'Cy' },
    ]);
  });
  afterAll(async () => {
    await pool?.end();
  });

  it('creates a room owned by its creator, who is its host', async () => {
    const { slug } = await createRoom(db, 'ana', { name: 'Movie night', visibility: 'link' });
    expect(slug).toMatch(/^[A-Za-z0-9_-]{10}$/);
    const room = await getRoom(db, slug);
    expect(room).toMatchObject({ name: 'Movie night', ownerId: 'ana', ownerName: 'Ana', visibility: 'link' });
    const members = await db.select().from(roomMembers);
    expect(members.find((m) => m.userId === 'ana')?.role).toBe('host');
  });

  it('gives the owner the host role on entering, everyone else member, and lists rooms by activity', async () => {
    const first = await createRoom(db, 'ana', { name: 'First', visibility: 'link' });
    const second = await createRoom(db, 'cy', { name: 'Second', visibility: 'link' });
    const r1 = await getRoom(db, first.slug);
    const r2 = await getRoom(db, second.slug);
    if (!r1 || !r2) throw new Error('rooms missing');
    expect(await enterRoom(db, r1, 'ana')).toBe('host');
    expect(await enterRoom(db, r2, 'ben')).toBe('member');
    expect(await enterRoom(db, r1, 'ben')).toBe('member'); // Most recent: First.
    const bens = await listMyRooms(db, 'ben');
    expect(bens.map((r) => r.name)).toEqual(['First', 'Second']);
    expect(bens[0]).toMatchObject({ isOwner: false, ownerName: 'Ana' });
    expect((await listMyRooms(db, 'ana')).every((r) => r.isOwner)).toBe(true);
  });

  it('lists public rooms used in the last day only, never link-only ones', async () => {
    const live = await createRoom(db, 'cy', { name: 'Open house', visibility: 'public' });
    const stale = await createRoom(db, 'cy', { name: 'Old party', visibility: 'public' });
    await createRoom(db, 'cy', { name: 'Private', visibility: 'link' });
    await db.update(rooms).set({ lastActiveAt: sql`now() - interval '2 days'` }).where(sql`${rooms.slug} = ${stale.slug}`);
    const names = (await listPublicRooms(db, 'ben')).map((r) => r.name);
    expect(names).toContain('Open house');
    expect(names).not.toContain('Old party');
    expect(names).not.toContain('Private');
    expect((await listPublicRooms(db, 'cy')).find((r) => r.slug === live.slug)?.isOwner).toBe(true);
  });

  it('lets only the owner delete a room, and removes its members with it', async () => {
    const { slug } = await createRoom(db, 'ana', { name: 'Doomed', visibility: 'link' });
    const room = await getRoom(db, slug);
    if (!room) throw new Error('room missing');
    await enterRoom(db, room, 'ben');
    expect(await deleteRoom(db, slug, 'ben')).toBe(false);
    expect(await deleteRoom(db, slug, 'ana')).toBe(true);
    expect(await getRoom(db, slug)).toBeNull();
    const left = await db.select().from(roomMembers).where(sql`${roomMembers.roomId} = ${room.id}`);
    expect(left).toEqual([]);
  });

  it('deleting a person deletes their rooms and memberships', async () => {
    await db.insert(users).values({ id: 'temp', name: 'Temp' });
    const { slug } = await createRoom(db, 'temp', { name: 'Temporary', visibility: 'public' });
    await db.delete(users).where(sql`${users.id} = 'temp'`);
    expect(await getRoom(db, slug)).toBeNull();
  });

  it('enforces room names and visibility in the database too', async () => {
    await expect(db.insert(rooms).values({ slug: 'abcdefghij', name: '', ownerId: 'ana' })).rejects.toThrow();
    await expect(
      db.execute(sql`INSERT INTO rooms (slug, name, owner_id, visibility) VALUES ('abcdefghik', 'x', 'ana', 'secret')`),
    ).rejects.toThrow();
    await expect(db.execute(sql`INSERT INTO rooms (slug, name, owner_id) VALUES ('bad slug!', 'x', 'ana')`)).rejects.toThrow();
  });

  it('validates new-room input', () => {
    expect(newRoomSchema.safeParse({ name: '  Friday  ' }).data).toEqual({ name: 'Friday', visibility: 'link' });
    expect(newRoomSchema.safeParse({ name: '' }).success).toBe(false);
    expect(newRoomSchema.safeParse({ name: 'x'.repeat(61) }).success).toBe(false);
    expect(newRoomSchema.safeParse({ name: 'x', visibility: 'secret' }).success).toBe(false);
  });

  it('applies migrations once and refuses an edited one', async () => {
    const client = new pg.Client({ connectionString: TEST_DATABASE_URL });
    await client.connect();
    try {
      expect(await migrate(client, MIGRATIONS)).toEqual([]);
      await client.query(`UPDATE schema_migrations SET checksum = 'edited' WHERE name = '0001_init.sql'`);
      await expect(migrate(client, MIGRATIONS)).rejects.toThrow(/changed after it was applied/);
    } finally {
      await client.end();
    }
  });
});
