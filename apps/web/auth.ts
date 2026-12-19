// Google sign-in with Auth.js. Sessions live in the database (revocable, and deleted with the account).
// Google is asked for the basic profile only: name, email and photo. The email stays in the database.
import { DrizzleAdapter } from '@auth/drizzle-adapter';
import NextAuth from 'next-auth';
import Google from 'next-auth/providers/google';
import { accounts, sessions, users, verificationTokens } from '@/db/schema';
import { withoutProviderTokens } from '@/lib/auth-adapter';
import { dbProblem, getDb } from '@/lib/db';

declare module 'next-auth' {
  interface Session {
    user: { id: string; name?: string | null; image?: string | null };
  }
}

/** True when the Google client ID and secret are set, so the "Sign in with Google" button can show. */
export function googleConfigured(): boolean {
  return Boolean(process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET) && dbProblem() === null;
}

export const { handlers, auth, signIn, signOut } = NextAuth(() => {
  // Without a database there is nowhere to keep accounts: sign-in stays off and auth() returns null.
  if (dbProblem()) return { providers: [], session: { strategy: 'jwt' } };
  const adapter = withoutProviderTokens(
    DrizzleAdapter(getDb(), {
      usersTable: users,
      accountsTable: accounts,
      sessionsTable: sessions,
      verificationTokensTable: verificationTokens,
    }),
  );
  return {
    adapter,
    providers: googleConfigured() ? [Google] : [],
    session: { strategy: 'database', maxAge: 30 * 24 * 60 * 60, updateAge: 24 * 60 * 60 },
    callbacks: {
      // What the browser can read from /api/auth/session: no email, just what the app shows.
      session: ({ session, user }) => ({
        expires: session.expires,
        user: { id: user.id, name: user.name ?? null, image: user.image ?? null },
      }),
    },
  };
});
