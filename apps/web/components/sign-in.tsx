'use client';
import { useState, type FormEvent, type ReactNode } from 'react';
import { signInWithGoogle } from '@/app/actions';
import { writeDevToken } from '@/lib/identity';

export function Panel({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-panel bg-panel ${className}`}>{children}</section>;
}

export function ErrorPanel({ message }: { message: string }) {
  return (
    <Panel className="mx-auto mt-16 max-w-md p-8">
      <h1 className="text-2xl font-bold">Something isn’t set up</h1>
      <p role="alert" className="mt-2 text-ink-2">
        {message}
      </p>
    </Panel>
  );
}

/**
 * Sign-in for a page that needs it: Google when configured, and the local pretend sign-in under next dev.
 * `redirectTo` is where Google sends the person back to.
 */
export function SignInPanel(props: {
  google: boolean;
  dev: boolean;
  redirectTo: string;
  title?: string;
  onSignedIn: () => void;
}) {
  const { google, dev, redirectTo, onSignedIn } = props;
  return (
    <Panel className="mx-auto mt-16 max-w-md p-8">
      <h1 className="text-2xl font-bold">{props.title ?? 'Sign in to continue'}</h1>
      <p className="mt-2 text-ink-2">
        Other people in a room see your name and photo. Your email stays private.
      </p>
      {google && (
        <form action={signInWithGoogle} className="mt-6">
          <input type="hidden" name="redirectTo" value={redirectTo} />
          <button
            type="submit"
            data-testid="google-sign-in"
            className="flex w-full items-center justify-center gap-3 rounded-full bg-ink px-5 py-3 font-bold text-page"
          >
            <GoogleMark />
            Continue with Google
          </button>
        </form>
      )}
      {dev && <DevSignIn onSignedIn={onSignedIn} separated={google} />}
      {!google && !dev && (
        <p className="mt-6 rounded-panel bg-raised p-4 text-sm text-ink-2">
          Google sign-in isn’t set up on this site yet. Add AUTH_GOOGLE_ID and AUTH_GOOGLE_SECRET (see the README).
        </p>
      )}
    </Panel>
  );
}

function DevSignIn({ onSignedIn, separated }: { onSignedIn: () => void; separated: boolean }) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/dev/sign-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      const text = await res.text();
      let body: { token?: string; error?: string } = {};
      try {
        body = JSON.parse(text) as typeof body;
      } catch {
        // Not JSON (a crash page or an empty reply): fall back to the status below.
      }
      if (!res.ok || !body.token) {
        throw new Error(body.error ?? `Sign-in failed (${res.status}). Check the terminal running npm run dev:web.`);
      }
      writeDevToken(body.token);
      onSignedIn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Sign-in failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={separated ? 'mt-6 border-t border-raised pt-6' : 'mt-6'}>
      <p className="text-xs font-semibold tracking-wide text-accent uppercase">Local testing only</p>
      <p className="mt-1 text-sm text-ink-2">
        Pick a name. Each browser tab is its own person, so paste the room link into a new tab to be someone else.
      </p>
      <form onSubmit={submit} className="mt-3 flex gap-2">
        <label htmlFor="dev-name" className="sr-only">
          Your name
        </label>
        <input
          id="dev-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={40}
          required
          placeholder="Your name"
          className="min-w-0 flex-1 rounded-full bg-raised px-4 py-2 outline-none placeholder:text-ink-2 focus-visible:ring-2 focus-visible:ring-ink"
        />
        <button
          type="submit"
          disabled={busy}
          className="rounded-full bg-accent px-5 py-2 font-bold text-on-accent disabled:opacity-60"
        >
          Join
        </button>
      </form>
      {error && (
        <p role="alert" className="mt-3 text-sm text-ink-2">
          {error}
        </p>
      )}
    </div>
  );
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" width="18" height="18" aria-hidden>
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.6 13.3l7.9 6.2C12.4 13.7 17.7 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.7c4.3-4 6.9-9.9 6.9-17.1z" />
      <path fill="#FBBC05" d="M10.5 28.5c-.5-1.4-.8-2.9-.8-4.5s.3-3.1.8-4.5l-7.9-6.2C.9 16.6 0 20.2 0 24s.9 7.4 2.6 10.7l7.9-6.2z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.3-8.5 2.3-6.3 0-11.6-4.2-13.5-10l-7.9 6.2C6.6 42.6 14.6 48 24 48z" />
    </svg>
  );
}
