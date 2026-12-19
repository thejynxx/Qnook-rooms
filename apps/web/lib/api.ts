import 'server-only';
import { currentUser, type AppUser } from './current-user';
import { dbProblem, getDb, type Db } from './db';
import { NO_STORE, isSameOrigin, secretProblem } from './server-env';

/** A JSON reply that is never cached. */
export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: NO_STORE });
}

export function errorJson(message: string, status: number): Response {
  return json({ error: message }, status);
}

/**
 * Common checks for the room API: same-site request (for anything that changes data), configured
 * database and secret, and a signed-in person. Returns either a ready context or the error reply.
 */
export async function requireUser(
  request: Request,
  options: { changesData: boolean },
): Promise<{ ok: true; user: AppUser; db: Db } | { ok: false; response: Response }> {
  if (options.changesData && !isSameOrigin(request)) return { ok: false, response: errorJson('Forbidden', 403) };
  const problem = dbProblem() ?? secretProblem();
  if (problem) return { ok: false, response: errorJson(problem, 500) };
  const user = await currentUser(request);
  if (!user) return { ok: false, response: errorJson('Sign in first', 401) };
  return { ok: true, user, db: getDb() };
}
