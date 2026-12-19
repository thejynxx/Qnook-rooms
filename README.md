# Qnook Rooms

**Watch YouTube together, in sync.** Friends sign in with Google, join a room from a link, and see the same video at the same moment, with a shared queue and chat.

> **Status: phase 2 of 7 (sync engine).** The room server runs rooms end to end, and the sync engine keeps players together: in a simulation of 5 people on 50–300 ms connections with clocks up to 10 s off, every player stays within 0.8 s of the others. The room page with the YouTube player comes in phase 3. See [the plan](#roadmap).

Independent open-source project. Not affiliated with Google or YouTube.

## How it works

| Part | Where | Job |
| --- | --- | --- |
| Website | `apps/web` (Next.js on Vercel) | Pages, Google sign-in, room records, room tickets |
| Room server | `apps/rooms` (Cloudflare Worker + one Durable Object per room) | Live state, clock, queue and chat over WebSockets |
| Protocol | `packages/protocol` | Message schemas and sync maths shared by both |

Each room is a single Durable Object, so one place owns that room's clock and state. Browsers sync their clocks to it and correct their own YouTube player to match.

## Run it locally

Requires Node.js 22.19 or newer (Wrangler refuses older versions; Node 24 LTS works) and **npm 11** (npm 10 fails to install this dependency tree). If `npm -v` shows 10, run `npm install -g npm@11` first.

```bash
npm install
cp apps/web/.env.example apps/web/.env.local
cp apps/rooms/.dev.vars.example apps/rooms/.dev.vars

npm run dev:rooms   # room server on http://localhost:8787
npm run dev:web     # website on http://localhost:3000
```

With the room server running, see a room in action from a second terminal:

```bash
npm run demo:rooms  # Alice (host) and Bob join a room, play, pause, queue, chat and more
```

And watch the sync engine keep 5 simulated people together, second by second (no server needed):

```bash
npm run demo:sync   # SEED=2 npm run demo:sync for a different set of connections
```

Phases 0 to 4 need no accounts. Google, Neon, Cloudflare and Vercel setup comes in phase 5 and 7.

## Checks

```bash
npm run check       # type-check, lint, unit tests (including the Durable Object in workerd), build
npm run build && npm run test:e2e   # browser tests; set CHROME_PATH to use a local Chrome
```

After editing `apps/rooms/wrangler.jsonc`, regenerate the Worker types with `npm run types -w @qnook-rooms/rooms`.

## Roadmap

- [x] **0. Setup:** monorepo, room server skeleton with clock-sync ping, home page, tests and CI
- [x] **1. Room server:** state, intents, permissions, versioning, snapshots, rate limits
- [x] **2. Sync engine:** expected position, drift correction, latency simulation
- [ ] **3. Room page:** embedded YouTube player, Join playback, synced controls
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
- Each room keeps its own chat (the last 200 messages), queue and list of removed people, and nothing else.
- Joining a room takes a signed ticket that lasts 60 seconds, works once, and only for that room.
- Chat is shown as plain text, every message is checked, and every connection is rate-limited.
- Found a security problem? Please open a private security advisory on GitHub rather than a public issue.

## Rules the code follows

- The YouTube player is the official embedded player, at least 480 by 270 px, with nothing covering it or its controls.
- Playback with sound starts only after a member taps Join playback.
- The site keeps a `strict-origin-when-cross-origin` referrer policy so YouTube can identify it.
- No raw HTML anywhere (enforced by lint), no downloads, no audio-only or hidden players.

## Licence

[MIT](LICENSE) © 2026 [Jynxx](https://github.com/thejynxx) and [Nandani](https://github.com/Nandani-9)
