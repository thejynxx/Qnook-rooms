# Qnook Rooms

**Watch YouTube together, in sync.** Friends sign in with Google, join a room from a link, and see the same video at the same moment, with a shared queue and chat.

> **Status: phase 0 of 7 (project setup).** The room server answers clock-sync pings and the home page is up. Rooms, sync, queue and chat arrive in the next phases. See [the plan](#roadmap).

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

Phases 0 to 4 need no accounts. Google, Neon, Cloudflare and Vercel setup comes in phase 5 and 7.

## Checks

```bash
npm run check       # type-check, lint, unit tests (including the Durable Object in workerd), build
npm run build && npm run test:e2e   # browser tests; set CHROME_PATH to use a local Chrome
```

After editing `apps/rooms/wrangler.jsonc`, regenerate the Worker types with `npm run types -w @qnook-rooms/rooms`.

## Roadmap

- [x] **0. Setup:** monorepo, room server skeleton with clock-sync ping, home page, tests and CI
- [ ] **1. Room server:** state, intents, permissions, versioning, snapshots, rate limits
- [ ] **2. Sync engine:** expected position, drift correction, latency simulation
- [ ] **3. Room page:** embedded YouTube player, Join playback, synced controls
- [ ] **4. Queue, chat and presence**
- [ ] **5. Google sign-in, rooms and room tickets**
- [ ] **6. Reconnects and host controls**
- [ ] **7. Polish and deploy**

## Rules the code follows

- The YouTube player is the official embedded player, at least 480 by 270 px, with nothing covering it or its controls.
- Playback with sound starts only after a member taps Join playback.
- The site keeps a `strict-origin-when-cross-origin` referrer policy so YouTube can identify it.
- No raw HTML anywhere (enforced by lint), no downloads, no audio-only or hidden players.

## Licence

[MIT](LICENSE) © 2026 [Jynxx](https://github.com/thejynxx) and [Nandani](https://github.com/Nandani-9)
