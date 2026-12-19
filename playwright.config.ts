import { defineConfig, devices } from '@playwright/test';

// Browser tests. Build first (npm run build), then npm run test:e2e.
// Set CHROME_PATH to use a locally installed Chromium instead of Playwright's download.
//
// Two copies of the website run:
// - the production build on :3000, for what real visitors get (headers, pages, no dev sign-in);
// - `next dev` on :3001 with the room server on :8787, for room tests, which need the local sign-in
//   and the test player. A test-only secret is passed on the command line; no .env files are needed.

const TEST_SECRET = 'e2e-only-room-ticket-secret-0123456789abcdef';
const ROOMS_URL = 'ws://localhost:8787';
const launchOptions = process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {};

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  workers: 1,
  use: { ...devices['Desktop Chrome'], launchOptions },
  projects: [
    { name: 'production', testMatch: /home\.spec\.ts/, use: { baseURL: 'http://localhost:3000' } },
    { name: 'rooms', testMatch: /room\.spec\.ts/, use: { baseURL: 'http://localhost:3001' } },
  ],
  webServer: [
    {
      command: 'npm run start -w @qnook-rooms/web',
      url: 'http://localhost:3000',
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      env: { ROOM_TICKET_SECRET: TEST_SECRET, NEXT_PUBLIC_ROOMS_URL: ROOMS_URL },
    },
    {
      command: `npm run dev -w @qnook-rooms/rooms -- --port 8787 --var ROOM_TICKET_SECRET:${TEST_SECRET}`,
      url: 'http://localhost:8787/health',
      reuseExistingServer: !process.env.CI,
      timeout: 90_000,
      env: { WRANGLER_SEND_METRICS: 'false' },
    },
    {
      command: 'npm run dev -w @qnook-rooms/web -- --port 3001',
      url: 'http://localhost:3001',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: { ROOM_TICKET_SECRET: TEST_SECRET, NEXT_PUBLIC_ROOMS_URL: ROOMS_URL, NEXT_TELEMETRY_DISABLED: '1' },
    },
  ],
});
