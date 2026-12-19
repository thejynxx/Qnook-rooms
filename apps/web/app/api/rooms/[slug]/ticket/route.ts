// Issues a room ticket: a 60-second, single-use token the room server checks before letting a browser in.
// Carries a display name and photo, never an email address. The owner's ticket says "host".
import { SignJWT } from 'jose';
import { SLUG_PATTERN, TICKET_TTL_SECONDS } from '@qnook-rooms/protocol';
import { errorJson, json, requireUser } from '@/lib/api';
import { enterRoom, getRoom } from '@/lib/rooms';
import { ticketSecret } from '@/lib/server-env';

export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }): Promise<Response> {
  const { slug } = await params;
  if (!SLUG_PATTERN.test(slug)) return errorJson('Unknown room', 404);
  const ctx = await requireUser(request, { changesData: true });
  if (!ctx.ok) return ctx.response;

  const room = await getRoom(ctx.db, slug);
  if (!room) return errorJson('This room doesn’t exist, or its owner deleted it.', 404);
  const role = await enterRoom(ctx.db, room, ctx.user.id);

  const now = Math.floor(Date.now() / 1000);
  const ticket = await new SignJWT({ name: ctx.user.name.slice(0, 80), picture: ctx.user.image, room: slug, role })
    .setProtectedHeader({ alg: 'HS256' })
    .setJti(crypto.randomUUID())
    .setSubject(ctx.user.id)
    .setIssuedAt(now)
    .setExpirationTime(now + TICKET_TTL_SECONDS)
    .sign(ticketSecret());
  return json({ ticket });
}
