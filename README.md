# Qnook Rooms

**Watch YouTube together, in sync.** Friends sign in with Google, join a room from a link, and see the same video at the same moment, with a shared queue and chat.

> **Status: phase 5 of 7 (Google sign-in and rooms).** Sign in with Google, create rooms, find them again in "My rooms", and watch in sync with a shared queue and chat. Runs on your own computer for now; going live is phase 7. See [the plan](#roadmap).

Independent open-source project. Not affiliated with Google or YouTube.

## How it works

| Part | Where | Job |
| --- | --- | --- |
| Website | `apps/web` (Next.js on Vercel) | Pages, Google sign-in, room records, room tickets |
| Room server | `apps/rooms` (Cloudflare Worker + one Durable Object per room) | Live state, clock, queue and chat over WebSockets |
| Protocol | `packages/protocol` | Message schemas and sync maths shared by both |

Each room is a single Durable Object, so one place owns that room's clock and state. Browsers sync their clocks to it and correct their own YouTube player to match.

## Run it locally

Requires Node.js 22.19 or newer (Wrangler refuses older versions; Node 24 LTS works) and **npm 11** (npm 10 fails to install this dependency tree). If `npm -v` shows 10, run `npm install -g npm@11` first. You also need a free [Neon](https://neon.com) Postgres database (step 2).

1. **Install and copy the settings files**

   ```bash
   npm install
   cp apps/web/.env.example apps/web/.env.local          # Windows: copy apps\web\.env.example apps\web\.env.local
   cp apps/rooms/.dev.vars.example apps/rooms/.dev.vars  # Windows: copy apps\rooms\.dev.vars.example apps\rooms\.dev.vars
   ```

   The two files share a development-only ticket secret. Never use it outside your own computer.

2. **Database.** In Neon, create a project, press **Connect**, and copy the connection string. Paste it into `apps/web/.env.local` as `DATABASE_URL`, changing `sslmode=require` to `sslmode=verify-full` (same protection, no warning). Then create the tables:

   ```bash
   npm run db:migrate -w @qnook-rooms/web
   ```

3. **Auth secret.** Put 32 or more random characters in `AUTH_SECRET` (for example the output of `npx auth secret`).

4. **Run it**

   ```bash
   npm run dev:rooms   # terminal 1: room server on http://localhost:8787
   npm run dev:web     # terminal 2: website on http://localhost:3000
   ```

Open http://localhost:3000 and press **Start a room**. Without Google keys you get the local pretend sign-in: pick a name, create the room, then paste its link into a **new** tab (or another browser) and pick a second name. Each tab is its own person; "Duplicate tab" copies the first person instead. Tap **Join playback** in both, paste a YouTube link, and press **Play now**.

### Google sign-in (optional locally, needed for the live site)

1. In the [Google Cloud console](https://console.cloud.google.com), create a project (e.g. "Qnook Rooms").
2. Open **Google Auth Platform** and press **Get started**: app name, your support email, **Audience: External**, your contact email.
3. Under **Clients**, press **Create client**, choose **Web application**, and add the authorised redirect URI `http://localhost:3000/api/auth/callback/google` (add your live address in phase 7).
4. Copy the client ID and secret into `AUTH_GOOGLE_ID` and `AUTH_GOOGLE_SECRET` in `apps/web/.env.local`, and restart `npm run dev:web`. The secret is shown only once.

The app asks Google only for name, email and photo. With just these basic scopes, any Google user can sign in while the app is in "Testing", seeing a short testing notice; no Google verification is needed.

Without a browser, see a room or the sync engine at work from a terminal:

```bash
npm run demo:rooms  # Alice (host) and Bob join a room, play, pause, queue, chat and more (needs dev:rooms running)
npm run demo:sync   # 5 simulated people kept in sync, second by second (SEED=2 for different connections)
```

## Checks

```bash
npm run check       # type-check, lint, unit tests (including the Durable Object in workerd), build
npm run build && npm run test:e2e   # browser tests: production pages, plus rooms with 2 to 4 people
```

The database tests and browser tests need a **throwaway** Postgres (they wipe it): set `TEST_DATABASE_URL` for `npm run check` and `E2E_DATABASE_URL` for `npm run test:e2e`. Without `TEST_DATABASE_URL` the database tests are skipped and say so. The browser tests start their own servers; set `CHROME_PATH` to use a local Chrome. CI runs all of it against a Postgres service.

After editing `apps/rooms/wrangler.jsonc`, regenerate the Worker types with `npm run types -w @qnook-rooms/rooms`.

## Roadmap

- [x] **0. Setup:** monorepo, room server skeleton with clock-sync ping, home page, tests and CI
- [x] **1. Room server:** state, intents, permissions, versioning, snapshots, rate limits
- [x] **2. Sync engine:** expected position, drift correction, latency simulation
- [x] **3. Room page:** embedded YouTube player, Join playback, synced controls
- [ ] **4. Queue, chat and presence**
- [ ] **5. Google sign-in, rooms and room tickets**
- [ ] **6. Reconnects and host controls**
- [ ] **7. Polish and deploy**

## How sync works

The room server owns the truth: which video, playing or paused, and where it was at a moment on the server's clock. Each browser:

1. **Syncs its clock** with 5 pings on joining and 5 more every 30 s, keeping the one with the shortest round trip.
2. **Works out where the video should be:** the anchor position plus the time since, on the server's clock.
3. **Follows every change at once,** lining up tightly (within 0.25 s) because a change is a moment of movement anyway. A paused player about to start is lined up first, so it starts where the room will be.
4. **Checks once a second** and seeks only if more than 0.8 s off, waiting 2 s after any seek, never while buffering or during an ad.
5. **Learns how long its seeks, loads and starts take,** and aims that far ahead, then checks where it landed.
6. **Tells its own actions from the person's:** a player change that moves away from the room is the person's (sent to the room, or undone if they may not control playback); changes toward the room are its own and are ignored.

All of it lives in [`packages/protocol/src/sync`](packages/protocol/src/sync) as plain functions and a controller with no browser or YouTube code, so it is tested directly and in the simulation.

## Room protocol

Browsers talk to a room over one WebSocket at `/rooms/<slug>?ticket=<jwt>`. The ticket is a 60-second HS256 token from the website (`ROOM_TICKET_SECRET`), checked before the connection opens. Every message is JSON with `v: "qr/1"` and a `type`; the schemas live in [`packages/protocol/src/messages.ts`](packages/protocol/src/messages.ts).

| Browser sends | Who may | Notes |
| --- | --- | --- |
| `play`, `pause`, `seek`, `next`, `playNow` | Host, or everyone if the host allows | Refused as `stale` if the room changed since the browser last looked |
| `queueAdd` | Anyone | A YouTube link; private, removed and unembeddable videos are refused |
| `queueMove` | Host, or everyone if allowed | |
| `queueRemove` | Host, or the person who added it | |
| `chat` | Anyone | Plain text, up to 500 characters, 1 a second (bursts of 3) |
| `setControlMode`, `transferHost`, `removeMember` | Host | Removed people can't rejoin that room |
| `reportStatus` | Anyone | `watching`, `buffering`, `ad`; `ended` moves on only if the room's clock agrees |
| `ping` | Anyone | Clock sync |

The room answers with a `snapshot` on connect, then `state`, `queue`, `chat`, `members` and `error` messages. Each connection may send 10 intents a second.

## Privacy and security

- Google sign-in asks only for name, email and profile photo. Other people in a room see your name and photo, never your email.
- Google's access and refresh tokens are not stored: the app never calls Google's APIs.
- Sessions live in the database and are deleted with the account.
- Deleting a room erases its chat, queue and playback state on the room server too.
- Each room keeps its own chat (the last 200 messages), queue and list of removed people, and nothing else.
- Joining a room takes a signed ticket that lasts 60 seconds, works once, and only for that room.
- The YouTube player runs in privacy-enhanced mode (youtube-nocookie.com).
- Every page has a strict Content-Security-Policy with a fresh nonce, so only the site's own scripts and YouTube's player can run.
- Chat is shown as plain text, every message is checked, and every connection is rate-limited.
- Found a security problem? Please open a private security advisory on GitHub rather than a public issue.

## Rules the code follows

- The YouTube player is the official embedded player, at least 480 by 270 px, with nothing covering it or its controls.
- Playback with sound starts only after a member taps Join playback.
- The site keeps a `strict-origin-when-cross-origin` referrer policy so YouTube can identify it.
- No raw HTML anywhere (enforced by lint), no downloads, no audio-only or hidden players.

## Licence

[MIT](LICENSE) © 2026 [Jynxx](https://github.com/thejynxx) and [Nandani](https://github.com/Nandani-9)
