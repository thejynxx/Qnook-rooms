import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';
import { TEST_SECRET, fakeOEmbed } from './test/fixtures';

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.jsonc' },
      miniflare: {
        bindings: { ROOM_TICKET_SECRET: TEST_SECRET },
        // Every fetch the Worker makes (YouTube oEmbed) is answered here instead of the network.
        outboundService: (request: Request) => fakeOEmbed(request),
      },
    }),
  ],
  test: {
    include: ['test/**/*.test.ts'],
  },
});
