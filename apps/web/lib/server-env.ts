import 'server-only';

/** Shortest ticket secret accepted; the room server refuses shorter ones too. */
const MIN_SECRET_LENGTH = 32;

const SECRET_HELP =
  'The website has no ROOM_TICKET_SECRET. Copy apps/web/.env.example to apps/web/.env.local, then restart npm run dev:web.';

/** Explains what is wrong with the ticket secret, or null when it is usable. */
export function secretProblem(): string | null {
  const secret = process.env.ROOM_TICKET_SECRET;
  return !secret || secret.length < MIN_SECRET_LENGTH ? SECRET_HELP : null;
}

/** The secret shared with the room server. Throws if it is missing, so a misconfigured site fails loudly. */
export function ticketSecret(): Uint8Array {
  const problem = secretProblem();
  if (problem) throw new Error(problem);
  return new TextEncoder().encode(process.env.ROOM_TICKET_SECRET ?? '');
}

/**
 * True only under `next dev`. `next build` replaces process.env.NODE_ENV with "production", so in a
 * production build this is the constant false and the dev sign-in code is removed entirely.
 */
export const DEV_SIGN_IN = process.env.NODE_ENV === 'development' && !process.env.VERCEL;

/**
 * Refuses requests that didn't come from this site's own pages: browsers send Sec-Fetch-Site and
 * Origin on POSTs, so another site can't make a visitor's browser mint tickets for it.
 */
export function isSameOrigin(request: Request): boolean {
  const site = request.headers.get('sec-fetch-site');
  if (site !== null && site !== 'same-origin') return false;
  const origin = request.headers.get('origin');
  if (origin === null) return site === 'same-origin';
  return origin === new URL(request.url).origin;
}

export const NO_STORE = { 'Cache-Control': 'no-store' } as const;
