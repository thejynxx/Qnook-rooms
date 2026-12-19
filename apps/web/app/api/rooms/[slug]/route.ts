// One room: its name and owner (GET), or delete it (DELETE, owner only), which also erases its chat
// and queue on the room server.
import { SLUG_PATTERN } from '@qnook-rooms/protocol';
import { errorJson, json, requireUser } from '@/lib/api';
import { purgeRoom } from '@/lib/room-server';
import { deleteRoom, getRoom } from '@/lib/rooms';

type Params = { params: Promise<{ slug: string }> };

export async function GET(request: Request, { params }: Params): Promise<Response> {
  const { slug } = await params;
  if (!SLUG_PATTERN.test(slug)) return errorJson('Unknown room', 404);
  const ctx = await requireUser(request, { changesData: false });
  if (!ctx.ok) return ctx.response;
  const room = await getRoom(ctx.db, slug);
  if (!room) return errorJson('This room doesn’t exist, or its owner deleted it.', 404);
  return json({
    slug: room.slug,
    name: room.name,
    visibility: room.visibility,
    ownerName: room.ownerName ?? 'Someone',
    isOwner: room.ownerId === ctx.user.id,
  });
}

export async function DELETE(request: Request, { params }: Params): Promise<Response> {
  const { slug } = await params;
  if (!SLUG_PATTERN.test(slug)) return errorJson('Unknown room', 404);
  const ctx = await requireUser(request, { changesData: true });
  if (!ctx.ok) return ctx.response;
  const room = await getRoom(ctx.db, slug);
  if (!room) return errorJson('This room doesn’t exist', 404);
  if (room.ownerId !== ctx.user.id) return errorJson('Only the room’s owner can delete it', 403);
  // Erase the live data first: if that fails, the record stays and the owner can try again.
  try {
    await purgeRoom(slug);
  } catch (error) {
    console.error('Room purge failed', { error: String(error) });
    return errorJson('Couldn’t reach the room server to erase the room. Try again in a moment.', 502);
  }
  await deleteRoom(ctx.db, slug, ctx.user.id);
  return new Response(null, { status: 204 });
}
