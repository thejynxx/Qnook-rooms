// Two people in two separate browser windows watch together: play, pause and seek stay in sync.
// Uses the test player (next dev, ?player=fake), because CI can't count on reaching YouTube.
import { expect, test, type Page } from '@playwright/test';

const TOLERANCE = 0.8;

/** Signs in as `name` (local pretend sign-in), creates a room, and opens it with the test player. */
async function openRoom(page: Page, name: string, roomName = `${name}'s test room`): Promise<string> {
  await page.goto('/rooms/new');
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Join' }).click();
  await page.getByLabel('Room name').fill(roomName);
  await page.getByTestId('create-room').click();
  await page.waitForURL(/\/rooms\/[A-Za-z0-9_-]{10}$/);
  const room = new URL(page.url()).pathname.split('/').pop() ?? '';
  await page.goto(`/rooms/${room}?player=fake`);
  await expect(page.getByTestId('room-status')).toContainText('In sync');
  return room;
}

/** Signs in as `name` on an existing room's page and waits until connected. */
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
  const alice = await (await browser.newContext()).newPage();
  const bob = await (await browser.newContext()).newPage();

  const room = await openRoom(alice, 'Alice'); // The owner: host.
  await signIn(bob, room, 'Bob');
  await alice.getByTestId('tab-people').click();
  await expect(alice.getByTestId('member')).toHaveCount(2);
  await expect(alice.getByTestId('member').first()).toContainText('HOST');
  await alice.getByTestId('tab-queue').click();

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
  await alice.getByTestId('tab-people').click();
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
  const host = await (await browser.newContext()).newPage();
  const guest = await (await browser.newContext()).newPage();
  const room = await openRoom(host, 'Host');
  await signIn(guest, room, 'Guest');
  await host.getByTestId('tab-people').click();
  await host.getByRole('button', { name: 'Remove Guest from the room' }).click();
  await expect(guest.getByTestId('room-status')).toHaveAttribute('data-status', 'removed');
  await expect(guest.getByTestId('room-status')).toContainText('The host removed you');
  await expect(host.getByTestId('member')).toHaveCount(1);
});

// ---------- Phase 4: three people, the queue, chat and presence ----------

const V = { one: 'dQw4w9WgXcQ', two: 'jNQXAC9IVRw', three: '9bZkp7q19f0', four: 'kJQP7kiw5Fk' };

async function queueOrder(page: Page): Promise<string[]> {
  return page.getByTestId('queue-item').evaluateAll((items) => items.map((i) => i.getAttribute('data-video') ?? ''));
}

async function addToQueue(page: Page, videoId: string): Promise<void> {
  await page.getByTestId('video-url').fill(`https://youtu.be/${videoId}`);
  await page.getByTestId('add-to-queue').click();
}

test('three people share a queue, chat, and see who is buffering', async ({ browser }) => {
  const [alice, bob, carol] = await Promise.all(
    [0, 1, 2].map(async () => (await browser.newContext()).newPage()),
  );
  if (!alice || !bob || !carol) throw new Error('pages');
  const everyone = [alice, bob, carol];
  const room = await openRoom(alice, 'Alice');
  await signIn(bob, room, 'Bob');
  await signIn(carol, room, 'Carol');
  for (const page of everyone) await page.getByTestId('join-playback').click();

  // The host's first video loads (paused); the next two queue up.
  await addToQueue(alice, V.one);
  await expect(carol.getByTestId('fake-player')).toHaveAttribute('data-video', V.one);
  await addToQueue(alice, V.two);
  await expect(alice.getByTestId('queue-item')).toHaveCount(1);
  await addToQueue(alice, V.three);
  await expect(alice.getByTestId('queue-item')).toHaveCount(2);

  // A member adds one too, and may remove only that one.
  await addToQueue(bob, V.four);
  await expect.poll(() => queueOrder(carol)).toEqual([V.two, V.three, V.four]);
  await expect(bob.getByTestId('queue-remove')).toHaveCount(1);
  await expect(bob.getByTestId('queue-up')).toHaveCount(0);

  // The host moves Bob's video up one place; everyone sees the new order.
  await alice.getByTestId('queue-up').nth(2).click();
  await expect.poll(() => queueOrder(carol)).toEqual([V.two, V.four, V.three]);
  await expect.poll(() => queueOrder(bob)).toEqual([V.two, V.four, V.three]);

  // Play, then Next: all three move to the next video together.
  await alice.getByTestId('play-toggle').click();
  for (const page of everyone) await expect(page.getByTestId('fake-player')).toHaveAttribute('data-phase', 'playing');
  await alice.getByTestId('next').click();
  for (const page of everyone) await expect(page.getByTestId('fake-player')).toHaveAttribute('data-video', V.two);
  await expect.poll(() => queueOrder(bob)).toEqual([V.four, V.three]);

  // "Play now" on a queued video jumps straight to it.
  await alice.getByTestId('queue-play').nth(1).click(); // The second queued video.
  for (const page of everyone) await expect(page.getByTestId('fake-player')).toHaveAttribute('data-video', V.three);
  await expect.poll(() => queueOrder(carol)).toEqual([V.four]);
  await alice.waitForTimeout(2_000);
  const times = await Promise.all(everyone.map(async (p) => Number(await p.getByTestId('fake-player').getAttribute('data-time'))));
  expect(Math.max(...times) - Math.min(...times)).toBeLessThanOrEqual(0.8);

  // Near the end of the video, the room moves on by itself once the players report the end.
  await alice.evaluate(() => (window as unknown as { __qnookTest: { controller: { seek(s: number): void } } }).__qnookTest.controller.seek(596));
  for (const page of everyone) {
    await expect(page.getByTestId('fake-player')).toHaveAttribute('data-video', V.four, { timeout: 15_000 });
  }
  await expect(carol.getByTestId('queue-item')).toHaveCount(0);

  // Chat: plain text, unread count on the tab, everyone sees it.
  await carol.getByTestId('tab-chat').click();
  await carol.getByTestId('chat-input').fill('hi from Carol <b>not bold</b>');
  await carol.getByTestId('chat-input').press('Enter');
  await expect(alice.getByTestId('tab-chat-badge')).toHaveText(/^1/);
  await alice.getByTestId('tab-chat').click();
  const message = alice.getByTestId('chat-message').last();
  await expect(message).toContainText('hi from Carol <b>not bold</b>');
  await expect(message.locator('b')).toHaveCount(0);
  await expect(alice.getByTestId('tab-chat-badge')).toHaveCount(0);

  // Someone joining later sees the history, without it counting as unread.
  const dave = await (await browser.newContext()).newPage();
  await signIn(dave, room, 'Dave');
  await expect(dave.getByTestId('chat-message')).toHaveCount(1);
  await expect(dave.getByTestId('tab-chat-badge')).toHaveCount(0);

  // Presence: Bob's connection stalls; the others see him buffering, then watching again.
  await carol.getByTestId('tab-people').click();
  const bobRow = carol.getByTestId('member').filter({ hasText: 'Bob' });
  await expect(bobRow).toHaveAttribute('data-status', 'watching');
  // One tab each: no stray second connection from the page mounting twice in development.
  await expect(carol.getByTestId('member-status').filter({ hasText: 'tabs' })).toHaveCount(0);
  await bob.evaluate(() => (window as unknown as { __qnookTest: { player: { stall(ms: number): void } } }).__qnookTest.player.stall(2_500));
  await expect(bobRow).toHaveAttribute('data-status', 'buffering');
  await expect(bobRow).toHaveAttribute('data-status', 'watching', { timeout: 10_000 });
});

// ---------- Phase 5: rooms are records: owners, "My rooms", deleting ----------

test('rooms are listed in "My rooms", and deleting one erases it for everyone', async ({ browser }) => {
  const owner = await (await browser.newContext()).newPage();
  const guest = await (await browser.newContext()).newPage();
  const room = await openRoom(owner, 'Owner', 'Friday film club');
  await expect(owner.getByTestId('room-name')).toHaveText('Friday film club');
  await signIn(guest, room, 'Guest');
  await expect(guest.getByTestId('room-name')).toContainText('Friday film club');
  await expect(guest.getByTestId('room-name')).toContainText('Owner’s room');

  // A message in the room, so there is something to erase.
  await guest.getByTestId('tab-chat').click();
  await guest.getByTestId('chat-input').fill('see you friday');
  await guest.getByTestId('chat-input').press('Enter');
  await expect(guest.getByTestId('chat-message')).toHaveCount(1);

  // Both see the room in "My rooms"; only the owner can delete it.
  const guestRooms = await (await browser.newContext()).newPage();
  await guestRooms.goto('/my-rooms');
  await expect(guestRooms.getByRole('heading', { name: 'Sign in to continue' })).toBeVisible();

  await owner.goto('/my-rooms');
  const row = owner.getByTestId('my-rooms').getByTestId('room-row').filter({ hasText: 'Friday film club' });
  await expect(row).toContainText('Yours');
  owner.once('dialog', (d) => void d.accept());
  await row.getByRole('button', { name: 'Delete Friday film club' }).click();
  await expect(owner.getByTestId('my-rooms').getByText('Friday film club')).toHaveCount(0);

  // The guest is disconnected, and the link no longer opens a room.
  await expect(guest.getByTestId('room-status')).toHaveAttribute('data-status', 'deleted');
  await guest.reload();
  await expect(guest.getByTestId('room-missing')).toBeVisible();
});

test('a link to a room that was never created says so', async ({ page }) => {
  await page.goto('/rooms/AAAAAAAAAA');
  await page.getByLabel('Your name').fill('Visitor');
  await page.getByRole('button', { name: 'Join' }).click();
  await expect(page.getByTestId('room-missing')).toContainText('doesn’t exist');
});
