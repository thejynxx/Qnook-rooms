'use client';
// Who is signed in, from the browser's side. Google sign-in uses a cookie the browser sends by itself;
// the local pretend sign-in (next dev only) keeps a token per tab in sessionStorage and sends it as a header.
import { useCallback, useEffect, useState } from 'react';

const TOKEN_KEY = 'qnook-rooms:dev-token';
/** Fired on window when this tab signs in or out, so every part of the page updates. */
const IDENTITY_EVENT = 'qnook:identity';

export function readDevToken(): string | null {
  try {
    return window.sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null; // Storage blocked: the person signs in again each visit.
  }
}

export function writeDevToken(token: string | null): void {
  try {
    if (token) window.sessionStorage.setItem(TOKEN_KEY, token);
    else window.sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // Storage blocked: nothing to keep.
  }
  window.dispatchEvent(new Event(IDENTITY_EVENT));
}

/** Headers for calls to this site's API: the dev token, when there is one. */
export function authHeaders(): Record<string, string> {
  const token = readDevToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export interface Me {
  id: string;
  name: string;
  image: string | null;
  via: 'google' | 'dev';
}

export type MeState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; user: Me | null; google: boolean; dev: boolean };

/** Asks the site who is signed in. `refresh()` after signing in or out. */
export function useMe(): { me: MeState; refresh: () => void } {
  const [me, setMe] = useState<MeState>({ status: 'loading' });
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const sentToken = readDevToken();
      try {
        const res = await fetch('/api/me', { headers: authHeaders(), cache: 'no-store' });
        const body = (await res.json().catch(() => ({}))) as {
          user?: Me | null;
          google?: boolean;
          dev?: boolean;
          error?: string;
        };
        if (cancelled) return;
        if (!res.ok) {
          setMe({ status: 'error', message: body.error ?? `The site answered ${res.status}` });
          return;
        }
        // A dev token the site rejected (expired, or the secret changed) is dropped. Only the token this
        // request carried: an older reply arriving after a fresh sign-in must not drop the new token.
        if (!body.user && sentToken !== null && readDevToken() === sentToken) {
          try {
            window.sessionStorage.removeItem(TOKEN_KEY);
          } catch {
            // Storage blocked: nothing to remove.
          }
        }
        setMe({ status: 'ready', user: body.user ?? null, google: Boolean(body.google), dev: Boolean(body.dev) });
      } catch {
        if (!cancelled) setMe({ status: 'error', message: 'Couldn’t reach the site. Check your connection.' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [generation]);

  const refresh = useCallback(() => setGeneration((g) => g + 1), []);
  useEffect(() => {
    window.addEventListener(IDENTITY_EVENT, refresh);
    return () => window.removeEventListener(IDENTITY_EVENT, refresh);
  }, [refresh]);
  return { me, refresh };
}
