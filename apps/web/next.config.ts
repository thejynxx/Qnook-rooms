import type { NextConfig } from 'next';

const config: NextConfig = {
  // Don't advertise the framework and version to scanners.
  poweredByHeader: false,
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
          // No other site may put these pages in a frame (clickjacking). A full Content-Security-Policy
          // arrives with the YouTube player in phase 3, when its exact sources are known.
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
          { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
        ],
      },
    ];
  },
};

export default config;
