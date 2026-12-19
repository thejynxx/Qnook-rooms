// Who is signed in: name and photo only, for the page header. Never the email address.
import { googleConfigured } from '@/auth';
import { json, requireUser } from '@/lib/api';
import { DEV_SIGN_IN } from '@/lib/server-env';

export async function GET(request: Request): Promise<Response> {
  const ctx = await requireUser(request, { changesData: false });
  if (!ctx.ok) {
    if (ctx.response.status !== 401) return ctx.response;
    // Not signed in: say which ways to sign in exist here.
    return json({ user: null, google: googleConfigured(), dev: DEV_SIGN_IN }, 200);
  }
  const { id, name, image, via } = ctx.user;
  return json({ user: { id, name, image, via }, google: googleConfigured(), dev: DEV_SIGN_IN });
}
