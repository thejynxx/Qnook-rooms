// Issues a room ticket: a 60-second, single-use token the room server checks before letting a browser in.
// Carries a display name and photo, never an email address.
import { SignJWT } from 'jose';
import { SLUG_PATTERN, TICKET_TTL_SECONDS } from '@qnook-rooms/protocol';
import { devIdentityFrom } from '@/lib/dev-identity';
import { NO_STORE, isSameOrigin, secretProblem, ticketSecret } from '@/lib/server-env';

export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }): Promise<Response> {
  const { slug } = await params;
  if (!SLUG_PATTERN.test(slug)) return new Response('Unknown room', { status: 404, headers: NO_STORE });
  if (!isSameOrigin(request)) return new Response('Forbidden', { status: 403, headers: NO_STORE });
  const problem = secretProblem();
  if (problem) return new Response(problem, { status: 500, headers: NO_STORE });

  // Phase 5 adds Google sign-in here; until then only the local dev identity exists.
  const identity = await devIdentityFrom(request);
  if (!identity) return new Response('Sign in first', { status: 401, headers: NO_STORE });

  const now = Math.floor(Date.now() / 1000);
  const ticket = await new SignJWT({ name: identity.name, picture: null, room: slug, role: 'member' })
    .setProtectedHeader({ alg: 'HS256' })
    .setJti(crypto.randomUUID())
    .setSubject(identity.userId)
    .setIssuedAt(now)
    .setExpirationTime(now + TICKET_TTL_SECONDS)
    .sign(ticketSecret());
  return Response.json({ ticket }, { headers: NO_STORE });
}
