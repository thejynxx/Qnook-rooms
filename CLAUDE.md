# Qnook Rooms: notes for Claude

Website where friends watch YouTube in sync, with a shared queue and chat. The full brief is the master prompt in the plan doc ("Qnook Rooms: build plan and master prompt"); its rules apply here.

## Current phase

**Phase 5 (Google sign-in and rooms) is done.** Next: phase 6, resilience and host controls (reconnect with backoff and a banner, fresh ticket and snapshot on rejoin, host hand-off after the host is away 30 s, unembeddable video auto-skip, "sync paused" when the room server is unreachable; done when a 10 s network cut recovers by itself). Stop at the end of each phase and give the user steps to try it.

## Commands

- Install: `npm install` with npm 11 (`npx npm@11 install` if the machine has npm 10; npm 10 crashes on this tree).
- `npm run check`: type-check, lint, unit tests, build
- `npm run build && npm run test:e2e`: Playwright (set `CHROME_PATH` for a local Chrome)
- `npm run dev:rooms` (port 8787, needs `apps/rooms/.dev.vars`), `npm run dev:web` (port 3000)
- `npm run demo:rooms`: scripted two-person walk-through against the local room server
- `npm run demo:sync`: the sync simulation printed as a timeline (`SEED=n` to vary)
- `npm run types -w @qnook-rooms/rooms`: regenerate `worker-configuration.d.ts` after changing `wrangler.jsonc`

## Map

- `packages/protocol`: zod schemas for every message (`messages.ts`), playback state and `positionAt` (`playback.ts`), ticket claims (`ticket.ts`), limits (`limits.ts`), YouTube link parsing (`youtube.ts`), chat clean-up (`text.ts`), clock sync (`clock.ts`). Pure, unit-tested; both apps import it.
- `packages/protocol/src/rules.ts`: the playback rules (permissions, versions, play/pause/seek/next/playNow, end of video) as pure functions. The room server and the simulation both use them; change rules here only.
- `packages/protocol/src/sync`: `clock-sync.ts` (ping rounds), `drift.ts` (`decideSync`: what the player must do), `controller.ts` (`SyncController`: drives a `PlayerPort`, echo suppression, user-seek detection, status reports, learned leads, landing checks). Phase 3 wraps the YouTube IFrame player in a `PlayerPort`; phase 4's fake player does the same.
- `packages/protocol/test/sim`: deterministic simulation (seeded) of the server, network, clocks and players; `scenario.ts` is the scripted session. `demo/` prints it.
- `apps/rooms/src`: `index.ts` (routing, ticket check with jose, passes identity to the room in a header it rebuilds), `room.ts` (the `Room` Durable Object: intents, permissions, versioning, broadcasts, presence from WebSocket attachments), `store.ts` (SQLite: state, queue, chat, bans), `oembed.ts` (titles), `rate-limit.ts`.
- `apps/rooms/test`: tests run in workerd through `@cloudflare/vitest-plugin`; `fixtures.ts` holds the test secret and a fake oEmbed served via Miniflare's `outboundService`, so tests never touch the network. `evictDurableObject` covers restarts and hibernation.
- `apps/web`: Next.js App Router, Tailwind 4 with the Grove palette in `app/globals.css`, Figtree from `@fontsource-variable/figtree`.
  - `proxy.ts`: per-request CSP nonce (Next 16 "proxy", formerly middleware); 404s malformed room links. Root layout awaits `connection()` so every page renders per request.
  - `lib/server-env.ts`: `DEV_SIGN_IN` (true only under `next dev`; constant-folded away in builds), `ticketSecret()`, `isSameOrigin()`.
  - `auth.ts`: Auth.js v5, Google provider, Drizzle adapter, database sessions. Config is lazy (a function) so builds and pages need no database. Without `DATABASE_URL` sign-in is off. The session callback exposes id, name, image only. `lib/auth-adapter.ts` strips Google's tokens before they are stored.
  - `db/schema.ts` (Drizzle) and `db/migrations/*.sql` (the real DDL) must stay in step. `scripts/migrate.mjs` applies migrations (checksummed, advisory-locked); never edit an applied migration, add a new file. No drizzle-kit (its old esbuild had an advisory).
  - `lib/current-user.ts`: Google session first, then (dev only) the dev token header; dev users get real `user` rows. `lib/api.ts` `requireUser()` does same-origin, config and sign-in checks for every room API.
  - `lib/rooms.ts`: room records (create, get, enter, list mine/public, delete) as plain functions of `db`, tested against Postgres in `lib/rooms.test.ts`.
  - API: `/api/me`, `/api/rooms` (POST create), `/api/rooms/mine`, `/api/rooms/[slug]` (GET, DELETE owner-only: purges the room server first via `lib/room-server.ts`), `/api/rooms/[slug]/ticket` (owner gets role `host`).
  - Pages: `/rooms/new`, `/my-rooms`, `/rooms/[slug]`; `components/site-header.tsx` and `components/sign-in.tsx`; `lib/identity.ts` (`useMe`, dev token storage, `authHeaders()`).
  - `lib/dev-identity.ts` + `app/api/dev/sign-in`: local pretend sign-in. Tokens live in sessionStorage per tab and are signed with a key derived from the ticket secret, so they are never valid tickets.
  - `app/rooms/[slug]/panels.tsx`: the side column tabs (Queue, Chat, People). Chat renders plain text only (`whitespace-pre-wrap`, no linkify). "Play now" on a queue item = `queueMove` to 0, then `next`.
  - `app/rooms/[slug]/room-client.tsx`: the room page. `lib/room-session.ts` (WebSocket + SyncController, no React), `lib/youtube.ts` (IFrame API → PlayerPort, youtube-nocookie), `lib/fake-player.ts` (test player, `?player=fake`, dev only).
- `RoomSession.close()` is final: `connect()` checks it after awaiting the ticket, so React's dev double-mount can't leave a stray second connection.
- Test hook: with `?player=fake` (dev only) the page sets `window.__qnookTest = { player, controller }` so browser tests can seek, stall or pause like a person would.
- `e2e`: Playwright. `home.spec.ts` runs against the production build (:3000); `room.spec.ts` against `next dev` (:3001) and `wrangler dev` (:8787), all started by `playwright.config.ts` with a test-only secret.

## Protocol decisions

- Playback intents (`play`, `pause`, `seek`, `next`, `playNow`) and `ended` reports must carry the current version; others carry it but aren't refused for it. A stale intent gets an `error` (`stale`) followed by the latest `state`.
- Intents that wait on the network (`playNow`, `queueAdd`) re-check permissions, version and queue space after the await, because other messages can run meanwhile.
- The first person in becomes host. A ticket with role `host` (the owner) takes host back only if the current host isn't connected. Host hand-off after 30 s away is phase 6.
- A host adding the first video to an empty room loads it paused rather than queueing it.
- Newcomers get the snapshot only; join broadcasts skip them.
- Anyone who joins while the host isn't connected becomes host (so a room is never stuck without control).
- `POST /rooms/<slug>/purge` (Bearer purge token: HS256, `purpose: "purge"`, 60 s, single-use) closes every socket with 4004 and `deleteAll()`s the room's storage. Tickets and purge tokens can't stand in for each other.

## YouTube player notes

- `seekTo` on a cued video starts playback, so the adapter re-cues instead. A cued video reports time 0, so the adapter remembers the cue position.
- The IFrame API has no ad events: "ad" status is never reported yet. Revisit if a reliable signal exists.
- My sandbox can't reach YouTube; real-player behaviour must be checked by the user by hand each phase.

## Sync numbers (packages/protocol/src/sync/drift.ts)

Drift limit 0.8 s (checked each second), landing check 0.25 s (up to 2 retries after our own seek or load), resume alignment 0.1 s, paused alignment 0.15 s, 2 s hold-off after seeks, 3 s wait for the room to confirm a person's own player action. Simulation result: worst spread about 0.7 s, typical 0.1–0.4 s, 0–3 corrective seeks per person per 90 s session.

## Environment (apps/web/.env.local)

`NEXT_PUBLIC_ROOMS_URL`, `ROOM_TICKET_SECRET` (= apps/rooms/.dev.vars), `DATABASE_URL` (Neon, `sslmode=verify-full`), `AUTH_SECRET`, optional `AUTH_GOOGLE_ID`/`AUTH_GOOGLE_SECRET`, optional `ROOMS_INTERNAL_URL` (room server http address for purges; defaults to NEXT_PUBLIC_ROOMS_URL with ws→http). `AUTH_TRUST_HOST=true` only for production builds outside Vercel.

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
