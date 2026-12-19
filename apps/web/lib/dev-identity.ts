import 'server-only';
import { SignJWT, jwtVerify } from 'jose';
import { z } from 'zod';
import { DEV_SIGN_IN, ticketSecret } from './server-env';

// Local development only: a pretend sign-in where you pick a name. Each browser tab keeps its own
// token, so two tabs can be two people. Phase 5 replaces this with Google sign-in.

const DEV_TOKEN_HOURS = 12;

export const devNameSchema = z.string().trim().min(1).max(40);

export interface DevIdentity {
  userId: string;
  name: string;
}

/** A key of its own for dev tokens, derived from the ticket secret, so a dev token is never a valid ticket. */
async function devKey(): Promise<Uint8Array> {
  const label = new TextEncoder().encode('qnook-rooms dev identity v1:');
  const secret = ticketSecret();
  const input = new Uint8Array(label.length + secret.length);
  input.set(label);
  input.set(secret, label.length);
  return new Uint8Array(await crypto.subtle.digest('SHA-256', input));
}

export async function issueDevToken(name: string): Promise<{ token: string; identity: DevIdentity }> {
  if (!DEV_SIGN_IN) throw new Error('Dev sign-in is only available under next dev');
  const identity = { userId: `dev-${crypto.randomUUID().slice(0, 8)}`, name };
  const token = await new SignJWT({ name, kind: 'dev-identity' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(identity.userId)
    .setIssuedAt()
    .setExpirationTime(`${DEV_TOKEN_HOURS}h`)
    .sign(await devKey());
  return { token, identity };
}

const claimsSchema = z.object({ sub: z.string().min(1).max(64), name: devNameSchema, kind: z.literal('dev-identity') });

/** Reads a dev token from an `Authorization: Bearer` header. Always null outside next dev. */
export async function devIdentityFrom(request: Request): Promise<DevIdentity | null> {
  if (!DEV_SIGN_IN) return null;
  const header = request.headers.get('authorization') ?? '';
  const match = /^Bearer (.{1,4096})$/.exec(header);
  if (!match?.[1]) return null;
  try {
    const { payload } = await jwtVerify(match[1], await devKey(), { algorithms: ['HS256'] });
    const claims = claimsSchema.safeParse(payload);
    return claims.success ? { userId: claims.data.sub, name: claims.data.name } : null;
  } catch {
    return null; // Expired or tampered: the page asks for a name again.
  }
}
