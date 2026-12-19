import { defineConfig } from 'vitest/config';

// Only for `npm run demo:sync`: runs the demo file and lets it print.
export default defineConfig({
  test: { include: ['demo/**/*.test.ts'], silent: false, reporters: ['dot'] },
});
