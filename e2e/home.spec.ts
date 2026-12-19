import { expect, test } from '@playwright/test';

test('home page explains the product and sends the security headers', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  const response = await page.goto('/');
  const headers = response?.headers() ?? {};
  expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
  const csp = headers['content-security-policy'] ?? '';
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
  expect(csp).not.toContain('unsafe-eval');
  expect(csp).toContain('frame-src https://www.youtube-nocookie.com');
  expect(headers['x-frame-options']).toBe('DENY');
  expect(headers['permissions-policy']).toContain('camera=()');
  expect(headers['x-powered-by']).toBeUndefined();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Watch YouTube together, in sync.');
  await expect(page.getByRole('heading', { level: 2 })).toHaveCount(3);
  // The nonce lets the page's own scripts run: nothing was blocked.
  expect(errors.filter((e) => e.includes('Content Security Policy'))).toEqual([]);
});

test('each page load gets a different nonce', async ({ request }) => {
  const a = (await request.get('/')).headers()['content-security-policy'];
  const b = (await request.get('/')).headers()['content-security-policy'];
  expect(a).not.toEqual(b);
});

/** Auth.js reads Google's public OpenID settings before redirecting; some sandboxes can't reach Google. */
async function googleReachable(): Promise<boolean> {
  try {
    const res = await fetch('https://accounts.google.com/.well-known/openid-configuration', {
      signal: AbortSignal.timeout(5000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

test('"Start a room" signs in with Google, asking only for the basic profile', async ({ page }) => {
  test.skip(!(await googleReachable()), 'Google is not reachable from this machine, so the redirect cannot be built');
  const violations: string[] = [];
  page.on('console', (m) => m.text().includes('Content Security Policy') && violations.push(m.text()));
  // Stand in for Google's sign-in page and record where the site sent the browser.
  let googleUrl: URL | null = null;
  await page.route('https://accounts.google.com/**', async (route) => {
    googleUrl = new URL(route.request().url());
    await route.fulfill({ status: 200, contentType: 'text/html', body: '<title>Google</title>' });
  });

  await page.goto('/');
  await page.getByRole('link', { name: 'Start a room' }).click();
  await expect(page).toHaveURL(/\/rooms\/new$/);
  await expect(page.getByRole('heading', { name: 'Sign in to start a room' })).toBeVisible();
  await expect(page.getByLabel('Your name')).toHaveCount(0); // No pretend sign-in in production.
  await page.getByTestId('google-sign-in').click();
  await expect.poll(() => googleUrl?.pathname).toBe('/o/oauth2/v2/auth');

  const params = (googleUrl as URL | null)?.searchParams;
  expect(params?.get('scope')?.split(' ').sort()).toEqual(['email', 'openid', 'profile']);
  expect(params?.get('client_id')).toBe('e2e-fake-client.apps.googleusercontent.com');
  expect(params?.get('redirect_uri')).toBe('http://localhost:3000/api/auth/callback/google');
  expect(params?.get('response_type')).toBe('code');
  expect(params?.get('code_challenge_method')).toBe('S256'); // PKCE
  expect(violations).toEqual([]);
});

test('the session API never reveals more than name and photo', async ({ request }) => {
  const me = await (await request.get('/api/me')).json();
  expect(me).toEqual({ user: null, google: true, dev: false });
  expect((await request.get('/api/rooms/mine')).status()).toBe(401);
});

test('production has no dev sign-in and no tickets without signing in', async ({ request, baseURL }) => {
  const origin = { Origin: baseURL ?? '' };
  expect((await request.post('/api/dev/sign-in', { data: { name: 'x' }, headers: origin })).status()).toBe(404);
  expect((await request.post('/api/rooms/abcdefghij/ticket', { headers: origin })).status()).toBe(401);
  expect((await request.post('/api/rooms', { data: { name: 'x' }, headers: origin })).status()).toBe(401);
  expect((await request.post('/api/rooms/abcdefghij/ticket', { headers: { Origin: 'https://evil.example' } })).status()).toBe(403);
});

test('"Start a room" asks to sign in, with no pretend sign-in in production', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Start a room' }).click();
  await expect(page).toHaveURL(/\/rooms\/new$/);
  await expect(page.getByRole('heading', { name: 'Sign in to start a room' })).toBeVisible();
  await expect(page.getByTestId('google-sign-in')).toBeVisible();
  await expect(page.getByLabel('Your name')).toHaveCount(0);
});
