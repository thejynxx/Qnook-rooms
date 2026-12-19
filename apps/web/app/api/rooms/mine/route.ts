// "My rooms": rooms you created or joined, plus public rooms in use today.
import { json, requireUser } from '@/lib/api';
import { listMyRooms, listPublicRooms } from '@/lib/rooms';

export async function GET(request: Request): Promise<Response> {
  const ctx = await requireUser(request, { changesData: false });
  if (!ctx.ok) return ctx.response;
  const [mine, publicRooms] = await Promise.all([
    listMyRooms(ctx.db, ctx.user.id),
    listPublicRooms(ctx.db, ctx.user.id),
  ]);
  return json({ mine, public: publicRooms });
}
