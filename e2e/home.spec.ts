import { expect, test } from '@playwright/test';

test('home page explains the product', async ({ page }) => {
  const response = await page.goto('/');
  const headers = response?.headers() ?? {};
  expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
  expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(headers['x-frame-options']).toBe('DENY');
  expect(headers['permissions-policy']).toContain('camera=()');
  expect(headers['x-powered-by']).toBeUndefined();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Watch YouTube together, in sync.');
  await expect(page.getByRole('heading', { level: 2 })).toHaveCount(3);
});

