import 'server-only';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '@/db/schema';

export type Db = NodePgDatabase<typeof schema>;

const DB_HELP =
  'The website has no DATABASE_URL. Add your Neon connection string to apps/web/.env.local, run npm run db:migrate -w @qnook-rooms/web, then restart.';

/** Explains what is missing, or null when a database is configured. */
export function dbProblem(): string | null {
  return process.env.DATABASE_URL ? null : DB_HELP;
}

// One pool per server process. In development, Next reloads modules, so the pool lives on globalThis.
const globalForDb = globalThis as unknown as { qnookDb?: Db };

/** The database. Connections open on first use, so builds and pages that don't need it never connect. */
export function getDb(): Db {
  if (globalForDb.qnookDb) return globalForDb.qnookDb;
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error(DB_HELP);
  const db = drizzle(new Pool({ connectionString: url, max: 5, idleTimeoutMillis: 10_000 }), { schema });
  globalForDb.qnookDb = db;
  return db;
}
