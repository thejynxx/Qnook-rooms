// A fresh, migrated test database for each test file.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from '@/db/schema';
import type { Db } from '@/lib/db';
import { migrate } from '../scripts/migrate-lib.mjs';

export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
export const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '..', 'db', 'migrations');

export async function freshDb(): Promise<{ db: Db; pool: pg.Pool }> {
  if (!TEST_DATABASE_URL) throw new Error('TEST_DATABASE_URL is not set');
  const client = new pg.Client({ connectionString: TEST_DATABASE_URL });
  await client.connect();
  await client.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(client, MIGRATIONS);
  await client.end();
  const pool = new pg.Pool({ connectionString: TEST_DATABASE_URL, max: 3 });
  return { db: drizzle(pool, { schema }), pool };
}
