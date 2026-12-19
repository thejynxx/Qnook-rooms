import { defineConfig, devices } from '@playwright/test';

// Browser tests. Build first (npm run build), then npm run test:e2e.
// Set CHROME_PATH to use a locally installed Chromium instead of Playwright's download.
export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  use: {
    baseURL: 'http://localhost:3000',
    ...devices['Desktop Chrome'],
    launchOptions: process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
  },
  webServer: {
    command: 'npm run start -w @qnook-rooms/web',
    url: 'http://localhost:3000',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
