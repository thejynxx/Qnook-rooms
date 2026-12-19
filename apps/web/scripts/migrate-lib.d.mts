import type { Client } from 'pg';
export function migrate(client: Client, dir: string): Promise<string[]>;
