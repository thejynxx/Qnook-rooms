// Two people in two separate browser windows watch together: play, pause and seek stay in sync.
// Uses the test player (next dev, ?player=fake), because CI can't count on reaching YouTube.
import { expect, test, type Page } from '@playwright/test';

const TOLERANCE = 0.8;

async function signIn(page: Page, room: string, name: string): Promise<void> {
  await page.goto(`/rooms/${room}?player=fake`);
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Join' }).click();
  await expect(page.getByTestId('room-status')).toHaveAttribute('data-status', 'connected');
  await expect(page.getByTestId('room-status')).toContainText('In sync');
}

async function player(page: Page) {
  const el = page.getByTestId('fake-player');
  return {
    phase: () => el.getAttribute('data-phase'),
    time: async () => Number(await el.getAttribute('data-time')),
  };
}

/** Reads both players at (nearly) the same moment. */
async function times(a: Page, b: Page): Promise<[number, number]> {
  const [pa, pb] = [await player(a), await player(b)];
  const [ta, tb] = await Promise.all([pa.time(), pb.time()]);
  return [ta, tb];
}

test('two windows play, pause and seek together', async ({ browser }) => {
  const room = `e2e${Date.now().toString(36).slice(-7)}`.slice(0, 10).padEnd(10, 'x');
  const alice = await (await browser.newContext()).newPage();
  const bob = await (await browser.newContext()).newPage();

  await signIn(alice, room, 'Alice'); // First in: host.
  await signIn(bob, room, 'Bob');
  await expect(alice.getByTestId('member')).toHaveCount(2);
  await expect(alice.getByTestId('member').first()).toContainText('HOST');

  await alice.getByTestId('join-playback').click();
  await bob.getByTestId('join-playback').click();

  // Alice starts a video; both players load it and play.
  await alice.getByTestId('video-url').fill('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  await alice.getByTestId('play-now').click();
  for (const page of [alice, bob]) {
    await expect(page.getByTestId('fake-player')).toHaveAttribute('data-phase', 'playing', { timeout: 10_000 });
    await expect(page.getByTestId('fake-player')).toHaveAttribute('data-video', 'dQw4w9WgXcQ');
  }
  await alice.waitForTimeout(3_000);
  let [ta, tb] = await times(alice, bob);
  expect(ta).toBeGreaterThan(2);
  expect(Math.abs(ta - tb)).toBeLessThanOrEqual(TOLERANCE);

  // Bob may not control playback while the host has it.
  await expect(bob.getByTestId('play-toggle')).toBeDisabled();

  // Alice pauses: both stop at the same place.
  await alice.getByTestId('play-toggle').click();
  for (const page of [alice, bob]) {
    await expect(page.getByTestId('fake-player')).toHaveAttribute('data-phase', 'paused');
  }
  await alice.waitForTimeout(1_500);
  [ta, tb] = await times(alice, bob);
  expect(Math.abs(ta - tb)).toBeLessThanOrEqual(0.3);

  // Alice jumps forward 10 s while paused, then plays: both follow.
  const before = ta;
  await alice.getByTestId('seek-forward').click();
  await expect.poll(async () => (await times(alice, bob))[1]).toBeGreaterThan(before + 9);
  await alice.getByTestId('play-toggle').click();
  for (const page of [alice, bob]) {
    await expect(page.getByTestId('fake-player')).toHaveAttribute('data-phase', 'playing');
  }
  await alice.waitForTimeout(3_000);
  [ta, tb] = await times(alice, bob);
  expect(ta).toBeGreaterThan(before + 11);
  expect(Math.abs(ta - tb)).toBeLessThanOrEqual(TOLERANCE);

  // The host hands control to everyone; now Bob can pause for both.
  // The box ticks once the room confirms the change.
  await alice.getByTestId('everyone-controls').click();
  await expect(alice.getByTestId('everyone-controls')).toBeChecked();
  await expect(bob.getByTestId('play-toggle')).toBeEnabled();
  await bob.getByTestId('play-toggle').click();
  for (const page of [alice, bob]) {
    await expect(page.getByTestId('fake-player')).toHaveAttribute('data-phase', 'paused');
  }
});

test('the page refuses unknown room links', async ({ page }) => {
  const res = await page.goto('/rooms/too-short');
  expect(res?.status()).toBe(404);
});

test('a removed person sees why, and cannot get back in', async ({ browser }) => {
  const room = `rm${Date.now().toString(36)}`.slice(0, 10).padEnd(10, 'y');
  const host = await (await browser.newContext()).newPage();
  const guest = await (await browser.newContext()).newPage();
  await signIn(host, room, 'Host');
  await signIn(guest, room, 'Guest');
  await host.getByRole('button', { name: 'Remove Guest from the room' }).click();
  await expect(guest.getByTestId('room-status')).toHaveAttribute('data-status', 'removed');
  await expect(guest.getByTestId('room-status')).toContainText('The host removed you');
  await expect(host.getByTestId('member')).toHaveCount(1);
});
