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

test('"Start a room" opens a fresh room link', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Start a room' }).click();
  await expect(page).toHaveURL(/\/rooms\/[A-Za-z0-9_-]{10}$/);
  await expect(page.getByRole('heading', { name: 'Sign-in is coming' })).toBeVisible();
});

test('production has no dev sign-in and no tickets without signing in', async ({ request, baseURL }) => {
  const origin = { Origin: baseURL ?? '' };
  expect((await request.post('/api/dev/sign-in', { data: { name: 'x' }, headers: origin })).status()).toBe(404);
  expect((await request.post('/api/rooms/abcdefghij/ticket', { headers: origin })).status()).toBe(401);
  expect((await request.post('/api/rooms/abcdefghij/ticket', { headers: { Origin: 'https://evil.example' } })).status()).toBe(403);
});
