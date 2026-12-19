'use server';
// Sign in and out with Google. Form actions, so they work before any JavaScript loads.
import { signIn, signOut } from '@/auth';

/** Only same-site paths may be returned to after signing in. */
function safePath(path: unknown): string {
  return typeof path === 'string' && path.startsWith('/') && !path.startsWith('//') ? path : '/';
}

export async function signInWithGoogle(formData: FormData): Promise<void> {
  await signIn('google', { redirectTo: safePath(formData.get('redirectTo')) });
}

export async function signOutOfGoogle(): Promise<void> {
  await signOut({ redirectTo: '/' });
}
