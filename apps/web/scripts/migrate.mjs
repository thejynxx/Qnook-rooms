// npm run db:migrate -w @qnook-rooms/web
// Creates or updates the database tables. Reads DATABASE_URL from the environment or apps/web/.env.local.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { migrate } from './migrate-lib.mjs';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set. Put your Neon connection string in apps/web/.env.local (see .env.example).');
  process.exit(1);
}

const client = new pg.Client({ connectionString: url });
try {
  await client.connect();
  const applied = await migrate(client, join(dirname(fileURLToPath(import.meta.url)), '..', 'db', 'migrations'));
  console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Database is up to date.');
} catch (error) {
  console.error(`Migration failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
