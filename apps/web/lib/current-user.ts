import 'server-only';
import { sql } from 'drizzle-orm';
import { auth } from '@/auth';
import { users } from '@/db/schema';
import { getDb } from './db';
import { devIdentityFrom } from './dev-identity';
import { DEV_SIGN_IN } from './server-env';

export interface AppUser {
  id: string;
  name: string;
  /** Profile photo (https only), or null. */
  image: string | null;
  via: 'google' | 'dev';
}

function httpsOnly(url: string | null | undefined): string | null {
  return url && url.startsWith('https://') && url.length <= 2048 ? url : null;
}

/**
 * Who is making this request: a Google session (cookie), or, under next dev only, a dev token
 * (Authorization header). Dev users get a real row in "user" so rooms and members work the same.
 */
export async function currentUser(request: Request): Promise<AppUser | null> {
  const session = await auth();
  if (session?.user?.id) {
    return {
      id: session.user.id,
      name: session.user.name?.trim() || 'Someone',
      image: httpsOnly(session.user.image),
      via: 'google',
    };
  }
  if (!DEV_SIGN_IN) return null;
  const dev = await devIdentityFrom(request);
  if (!dev) return null;
  await getDb()
    .insert(users)
    .values({ id: dev.userId, name: dev.name })
    .onConflictDoUpdate({ target: users.id, set: { name: sql`excluded.name` } });
  return { id: dev.userId, name: dev.name, image: null, via: 'dev' };
}
