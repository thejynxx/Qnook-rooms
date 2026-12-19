// Adds a Content-Security-Policy with a fresh nonce to every page. Next.js puts the nonce on its own
// scripts; anything else trying to run script on the page is blocked. See CLAUDE.md, "Security and privacy".
import { NextResponse, type NextRequest } from 'next/server';
import { SLUG_PATTERN } from '@qnook-rooms/protocol';

const isDev = process.env.NODE_ENV === 'development';

/** The room server's origin, for connect-src. In production this is wss://… */
function roomsOrigin(): string {
  const url = process.env.NEXT_PUBLIC_ROOMS_URL ?? 'ws://localhost:8787';
  try {
    return new URL(url).origin.replace(/^http/, 'ws');
  } catch {
    return 'ws://localhost:8787';
  }
}

/** Room links that can't exist get a plain 404 before any page renders. */
function isBadRoomLink(pathname: string): boolean {
  const match = /^\/rooms\/([^/]+)\/?$/.exec(pathname);
  return match !== null && match[1] !== 'new' && !SLUG_PATTERN.test(match[1] ?? '');
}

export function proxy(request: NextRequest): NextResponse {
  if (isBadRoomLink(request.nextUrl.pathname)) {
    return new NextResponse('This room link isn’t valid.', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
  const nonce = btoa(crypto.randomUUID());
  const policy = [
    "default-src 'self'",
    // 'strict-dynamic' lets our own (nonce-carrying) scripts load YouTube's player API, and nothing else.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' https://www.youtube.com${isDev ? " 'unsafe-eval'" : ''}`,
    // Next's dev tools inject unstyled-by-nonce CSS, so dev allows inline styles. Browsers ignore
    // 'unsafe-inline' when a nonce is present, so production (nonce only) stays strict.
    isDev ? "style-src 'self' 'unsafe-inline'" : `style-src 'self' 'nonce-${nonce}'`,
    // The YouTube player and React set some style attributes from script.
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' data: blob: https://i.ytimg.com https://lh3.googleusercontent.com",
    "font-src 'self'",
    `connect-src 'self' ${roomsOrigin()}`,
    // The official player, in privacy-enhanced mode.
    'frame-src https://www.youtube-nocookie.com https://www.youtube.com',
    "media-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    // Google sign-in posts to this site, which redirects to Google's sign-in page.
    "form-action 'self' https://accounts.google.com",
    "frame-ancestors 'none'",
    ...(isDev ? [] : ['upgrade-insecure-requests']),
  ].join('; ');

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', policy);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', policy);
  return response;
}

export const config = {
  matcher: [
    {
      source: '/((?!api|_next/static|_next/image|favicon.ico).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
