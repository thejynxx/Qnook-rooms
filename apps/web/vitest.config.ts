import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Database tests run against a real Postgres named by TEST_DATABASE_URL (CI starts one). Without it they
// are skipped, and say so. The database is wiped before each test file: never point this at real data.
export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('.', import.meta.url)),
      // Next.js provides this marker module; outside Next it is a no-op.
      'server-only': fileURLToPath(new URL('./test/server-only.ts', import.meta.url)),
    },
  },
  test: { include: ['**/*.test.ts'], exclude: ['node_modules/**', '.next/**'], environment: 'node', fileParallelism: false },
});
