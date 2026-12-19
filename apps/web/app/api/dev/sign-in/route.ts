// Local development only: pick a name, get a token for this tab. Answers 404 in production builds.
import { z } from 'zod';
import { devNameSchema, issueDevToken } from '@/lib/dev-identity';
import { DEV_SIGN_IN, NO_STORE, isSameOrigin, secretProblem } from '@/lib/server-env';

const bodySchema = z.object({ name: devNameSchema });

export async function POST(request: Request): Promise<Response> {
  if (!DEV_SIGN_IN) return new Response('Not found', { status: 404 });
  if (!isSameOrigin(request)) return Response.json({ error: 'Forbidden' }, { status: 403, headers: NO_STORE });
  const problem = secretProblem();
  if (problem) return Response.json({ error: problem }, { status: 500, headers: NO_STORE });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Send JSON: {"name": "..."}' }, { status: 400, headers: NO_STORE });
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: 'Pick a name of 1 to 40 characters' }, { status: 400, headers: NO_STORE });
  }
  const { token, identity } = await issueDevToken(parsed.data.name);
  return Response.json({ token, ...identity }, { headers: NO_STORE });
}
