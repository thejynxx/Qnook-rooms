# Qnook Rooms: notes for Claude

Website where friends watch YouTube in sync, with a shared queue and chat. The full brief is the master prompt in the plan doc ("Qnook Rooms: build plan and master prompt"); its rules apply here.

## Current phase

**Phase 0 (setup) is done.** Next: phase 1, the room server (state, intents, permissions, versioning, snapshot, rate limits). Stop at the end of each phase and give the user steps to try it.

## Commands

- Install: `npm install` with npm 11 (`npx npm@11 install` if the machine has npm 10; npm 10 crashes on this tree).
- `npm run check`: type-check, lint, unit tests, build
- `npm run build && npm run test:e2e`: Playwright (set `CHROME_PATH` for a local Chrome)
- `npm run dev:rooms` (port 8787), `npm run dev:web` (port 3000)
- `npm run types -w @qnook-rooms/rooms`: regenerate `worker-configuration.d.ts` after changing `wrangler.jsonc`

## Map

- `packages/protocol`: zod message schemas (`messages.ts`), clock sync (`clock.ts`). Pure, unit-tested; both apps import it.
- `apps/rooms`: Worker entry and the `Room` Durable Object (SQLite storage, WebSocket Hibernation). Tests run in workerd through `@cloudflare/vitest-plugin`.
- `apps/web`: Next.js App Router, Tailwind 4 with the Grove palette in `app/globals.css`, Figtree from `@fontsource-variable/figtree`.
- `e2e`: Playwright tests against the built website.

## Hard rules

- No raw HTML (`innerHTML`, `dangerouslySetInnerHTML`); lint enforces it.
- YouTube: official embedded player only, ≥ 480 × 270 px, nothing over it or its controls, play with sound only after a tap, never `no-referrer`.
- Out of scope: downloads, audio-only or hidden players, calls, payments, ads, YouTube Data API.
- Ask the user before creating accounts, adding secrets, deploying, pushing or publishing, or adding dependencies not in the plan.
- npm 11 install scripts: only `esbuild` and `workerd` are allowed (`allowScripts` in package.json).
