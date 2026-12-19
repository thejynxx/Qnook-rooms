import 'server-only';
import { SignJWT } from 'jose';
import { ticketSecret } from './server-env';

/** The room server's HTTP address, from its WebSocket address (ws → http, wss → https). */
function roomServerHttpUrl(): string {
  const url = process.env.ROOMS_INTERNAL_URL ?? process.env.NEXT_PUBLIC_ROOMS_URL ?? 'ws://localhost:8787';
  return url.replace(/^ws(s?):\/\//, 'http$1://').replace(/\/$/, '');
}

/** Asks the room server to erase a deleted room's chat, queue and state. Throws if it can't. */
export async function purgeRoom(slug: string): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  const token = await new SignJWT({ purpose: 'purge', room: slug })
    .setProtectedHeader({ alg: 'HS256' })
    .setJti(crypto.randomUUID())
    .setIssuedAt(now)
    .setExpirationTime(now + 60)
    .sign(ticketSecret());
  const res = await fetch(`${roomServerHttpUrl()}/rooms/${slug}/purge`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (res.status !== 204) throw new Error(`Room server refused the purge (${res.status})`);
}
