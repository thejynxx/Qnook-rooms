// Create a room. The creator owns it and is its host.
import { errorJson, json, requireUser } from '@/lib/api';
import { createRoom, newRoomSchema } from '@/lib/rooms';

export async function POST(request: Request): Promise<Response> {
  const ctx = await requireUser(request, { changesData: true });
  if (!ctx.ok) return ctx.response;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return errorJson('Send JSON: {"name": "...", "visibility": "link" | "public"}', 400);
  }
  const parsed = newRoomSchema.safeParse(body);
  if (!parsed.success) return errorJson(parsed.error.issues[0]?.message ?? 'Invalid room', 400);
  const { slug } = await createRoom(ctx.db, ctx.user.id, parsed.data);
  return json({ slug }, 201);
}
