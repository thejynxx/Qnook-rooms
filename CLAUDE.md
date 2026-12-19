# Qnook Rooms: notes for Claude

Website where friends watch YouTube in sync, with a shared queue and chat. The full brief is the master prompt in the plan doc ("Qnook Rooms: build plan and master prompt"); its rules apply here.

## Current phase

**Phase 1 (room server) is done.** Next: phase 2, the sync engine (pure functions in packages/protocol plus a 5-client latency simulation). Stop at the end of each phase and give the user steps to try it.

## Commands

- Install: `npm install` with npm 11 (`npx npm@11 install` if the machine has npm 10; npm 10 crashes on this tree).
- `npm run check`: type-check, lint, unit tests, build
- `npm run build && npm run test:e2e`: Playwright (set `CHROME_PATH` for a local Chrome)
- `npm run dev:rooms` (port 8787, needs `apps/rooms/.dev.vars`), `npm run dev:web` (port 3000)
- `npm run demo:rooms`: scripted two-person walk-through against the local room server
- `npm run types -w @qnook-rooms/rooms`: regenerate `worker-configuration.d.ts` after changing `wrangler.jsonc`

## Map

- `packages/protocol`: zod schemas for every message (`messages.ts`), playback state and `positionAt` (`playback.ts`), ticket claims (`ticket.ts`), limits (`limits.ts`), YouTube link parsing (`youtube.ts`), chat clean-up (`text.ts`), clock sync (`clock.ts`). Pure, unit-tested; both apps import it.
- `apps/rooms/src`: `index.ts` (routing, ticket check with jose, passes identity to the room in a header it rebuilds), `room.ts` (the `Room` Durable Object: intents, permissions, versioning, broadcasts, presence from WebSocket attachments), `store.ts` (SQLite: state, queue, chat, bans), `oembed.ts` (titles), `rate-limit.ts`.
- `apps/rooms/test`: tests run in workerd through `@cloudflare/vitest-plugin`; `fixtures.ts` holds the test secret and a fake oEmbed served via Miniflare's `outboundService`, so tests never touch the network. `evictDurableObject` covers restarts and hibernation.
- `apps/web`: Next.js App Router, Tailwind 4 with the Grove palette in `app/globals.css`, Figtree from `@fontsource-variable/figtree`.
- `e2e`: Playwright tests against the built website.

## Protocol decisions

- Playback intents (`play`, `pause`, `seek`, `next`, `playNow`) and `ended` reports must carry the current version; others carry it but aren't refused for it. A stale intent gets an `error` (`stale`) followed by the latest `state`.
- Intents that wait on the network (`playNow`, `queueAdd`) re-check permissions, version and queue space after the await, because other messages can run meanwhile.
- The first person in becomes host. A ticket with role `host` (the owner) takes host back only if the current host isn't connected. Host hand-off after 30 s away is phase 6.
- A host adding the first video to an empty room loads it paused rather than queueing it.
- Newcomers get the snapshot only; join broadcasts skip them.

## Security and privacy (every phase)

The user asked for this to be kept up throughout. Check these at the end of every phase and say what was checked.

- **Collect the least:** Google sign-in asks for name, email and photo only. Email stays in the website's database and is never put in a ticket, sent to a room, shown to other members or logged.
- **Rooms see only** a person's display name, photo and an internal user ID. Room data (chat, queue, bans) stays in that room's Durable Object; chat keeps the last 200 messages.
- **Tickets:** HS256, 60 s, single-use (`jti`), bound to one room, checked before the WebSocket opens. The identity header the room trusts is always rebuilt by the Worker.
- **Secrets** live only in `.dev.vars` / `.env.local` (gitignored) and in Cloudflare/Vercel secret settings. Never in code, tests, logs, URLs other than the one-off ticket, or the client bundle. Production secrets are freshly generated random values, never the example ones.
- **Logs** carry no names, emails, chat text, tickets or IPs. Video IDs and error types are fine.
- **Input:** every message is zod-validated with size caps; chat is plain text only; no raw HTML anywhere (lint); rate limits on every connection.
- **Website headers:** `frame-ancestors 'none'`, `X-Frame-Options: DENY`, restrictive `Permissions-Policy`, HSTS, no `X-Powered-By`. Phase 3 adds a full Content-Security-Policy for the player.
- **Dependencies:** exact pins, `npm audit --audit-level=high` in CI, install scripts allowed only for esbuild and workerd. Ask before adding any dependency.
- **Later phases:** Auth.js database sessions with httpOnly, Secure, SameSite cookies; Origin checks on WebSocket upgrades in production; the dev sign-in impossible to enable in production; a way for people to delete their account and data.

## Hard rules

- No raw HTML (`innerHTML`, `dangerouslySetInnerHTML`); lint enforces it.
- YouTube: official embedded player only, ≥ 480 × 270 px, nothing over it or its controls, play with sound only after a tap, never `no-referrer`.
- Out of scope: downloads, audio-only or hidden players, calls, payments, ads, YouTube Data API.
- Ask the user before creating accounts, adding secrets, deploying, pushing or publishing, or adding dependencies not in the plan.
- npm 11 install scripts: only `esbuild` and `workerd` are allowed (`allowScripts` in package.json).
