// Checks a room ticket from the website before a browser is let into a room.
import { errors, jwtVerify } from 'jose';
import { TICKET_MAX_LIFETIME_SECONDS, purgeClaimsSchema, ticketClaimsSchema, type Identity } from '@qnook-rooms/protocol';

/** Shortest secret accepted. HS256 needs at least 256 bits of key to be worth anything. */
export const MIN_SECRET_LENGTH = 32;

export type TicketResult = { ok: true; identity: Identity } | { ok: false; reason: string };

export async function verifyTicket(token: string, secret: string, slug: string): Promise<TicketResult> {
  if (token.length === 0 || token.length > 8192) return { ok: false, reason: 'Missing ticket' };
  let payload: unknown;
  try {
    ({ payload } = await jwtVerify(token, new TextEncoder().encode(secret), {
      algorithms: ['HS256'],
      clockTolerance: 5,
      requiredClaims: ['exp', 'iat', 'sub', 'jti'],
    }));
  } catch (error) {
    if (error instanceof errors.JWTExpired) return { ok: false, reason: 'Ticket expired' };
    if (error instanceof errors.JOSEError) return { ok: false, reason: 'Invalid ticket' };
    throw error; // Not a ticket problem: let the Worker report it as a server error.
  }

  const claims = ticketClaimsSchema.safeParse(payload);
  if (!claims.success) return { ok: false, reason: 'Invalid ticket claims' };
  const { jti, sub, name, picture, room, role, iat, exp } = claims.data;
  if (room !== slug) return { ok: false, reason: 'Ticket is for another room' };
  if (exp - iat > TICKET_MAX_LIFETIME_SECONDS) return { ok: false, reason: 'Ticket lifetime too long' };

  return {
    ok: true,
    identity: { userId: sub, name, photo: picture ?? null, role, ticketId: jti, ticketExpiresAt: exp },
  };
}

export type PurgeResult = { ok: true; jti: string; exp: number } | { ok: false; reason: string };

/** Checks a purge token from the website (Authorization: Bearer). */
export async function verifyPurgeToken(token: string, secret: string, slug: string): Promise<PurgeResult> {
  if (token.length === 0 || token.length > 4096) return { ok: false, reason: 'Missing token' };
  let payload: unknown;
  try {
    ({ payload } = await jwtVerify(token, new TextEncoder().encode(secret), {
      algorithms: ['HS256'],
      clockTolerance: 5,
      requiredClaims: ['exp', 'iat', 'jti'],
    }));
  } catch (error) {
    if (error instanceof errors.JOSEError) return { ok: false, reason: 'Invalid token' };
    throw error;
  }
  const claims = purgeClaimsSchema.safeParse(payload);
  if (!claims.success) return { ok: false, reason: 'Invalid token claims' };
  if (claims.data.room !== slug) return { ok: false, reason: 'Token is for another room' };
  if (claims.data.exp - claims.data.iat > TICKET_MAX_LIFETIME_SECONDS) return { ok: false, reason: 'Token lifetime too long' };
  return { ok: true, jti: claims.data.jti, exp: claims.data.exp };
}
