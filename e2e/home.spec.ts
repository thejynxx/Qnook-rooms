import { expect, test } from '@playwright/test';

test('home page explains the product', async ({ page }) => {
  const response = await page.goto('/');
  expect(response?.headers()['referrer-policy']).toBe('strict-origin-when-cross-origin');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Watch YouTube together, in sync.');
  await expect(page.getByRole('heading', { level: 2 })).toHaveCount(3);
});

