import type { NextConfig } from 'next';

const config: NextConfig = {
  // The shared protocol package ships TypeScript source.
  transpilePackages: ['@qnook-rooms/protocol'],
  // Don't let `next dev` write AGENTS.md files into the repo; CLAUDE.md holds the project rules.
  agentRules: false,
  experimental: { agentUpgrade: false },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          // YouTube's embedded player identifies the site through the Referer header,
          // so this must never be no-referrer (YouTube API Services Required Minimum Functionality).
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
        ],
      },
    ];
  },
};

export default config;
