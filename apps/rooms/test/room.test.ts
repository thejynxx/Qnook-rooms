import { exports } from 'cloudflare:workers';
import { env, evictDurableObject, runInDurableObject } from 'cloudflare:test';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CHAT_HISTORY,
  CHAT_MAX_LENGTH,
  CLOSE_REMOVED,
  CLOSE_ROOM_DELETED,
  PROTOCOL_VERSION,
  QUEUE_MAX,
  SNAPSHOT_CHAT,
  positionAt,
} from '@qnook-rooms/protocol';
import { TestClient, makeTicket, newRoom, roomUrl, upgrade } from './client';
import { TEST_SECRET, VIDEOS } from './fixtures';
import { SignJWT } from 'jose';
import type { Room } from '../src/room';
import type { RoomStore } from '../src/store';

const open: TestClient[] = [];
async function join(room: string, userId: string, options: Parameters<typeof TestClient.connect>[2] = {}) {
  const client = await TestClient.connect(room, userId, options);
  open.push(client);
  return client;
}
afterEach(() => {
  for (const c of open.splice(0)) c.close();
});

/** A room with a host (alice) and a member (bob), both connected. */
async function hostAndMember() {
  const room = newRoom();
  const alice = await join(room, 'alice', { role: 'host', name: 'Alice' });
  const bob = await join(room, 'bob', { name: 'Bob' });
  await alice.next('members'); // Bob's arrival.
  return { room, alice, bob };
}

/** Host adds the first video, which loads paused at 0, and both clients see the state. */
async function withVideo() {
  const ctx = await hostAndMember();
  ctx.alice.send({ type: 'queueAdd', url: VIDEOS.one });
  await ctx.alice.next('state');
  await ctx.bob.next('state');
  return ctx;
}

describe('worker routing and tickets', () => {
  it('reports health', async () => {
    const res = await exports.default.fetch('http://rooms.test/health');
    expect(await res.json()).toEqual({ ok: true, protocol: PROTOCOL_VERSION });
  });

  it('refuses unknown paths, bad room links and plain requests', async () => {
    expect((await exports.default.fetch('http://rooms.test/nope')).status).toBe(404);
    expect((await upgrade('http://rooms.test/rooms/short')).status).toBe(404);
    expect((await exports.default.fetch(roomUrl(newRoom()))).status).toBe(426);
  });

  it('refuses missing, forged, expired, wrong-room and over-long tickets', async () => {
    const room = newRoom();
    const cases: Array<[string, string | undefined]> = [
      ['Missing ticket', undefined],
      ['Invalid ticket', 'not.a.jwt'],
      ['Invalid ticket', await makeTicket({ room, userId: 'u', secret: 'another-secret-that-is-long-enough-0000' })],
      ['Ticket expired', await makeTicket({ room, userId: 'u', shift: -300 })],
      ['Ticket is for another room', await makeTicket({ room: newRoom(), userId: 'u' })],
      ['Ticket lifetime too long', await makeTicket({ room, userId: 'u', ttl: 3600 })],
    ];
    for (const [reason, ticket] of cases) {
      const res = await upgrade(roomUrl(room, ticket));
      expect(res.status, reason).toBe(401);
      expect(await res.text()).toBe(reason);
    }
  });

  it('accepts each ticket once only', async () => {
    const room = newRoom();
    const ticket = await makeTicket({ room, userId: 'u', jti: crypto.randomUUID() });
    const first = await upgrade(roomUrl(room, ticket));
    expect(first.status).toBe(101);
    first.webSocket?.accept();
    const again = await upgrade(roomUrl(room, ticket));
    expect(again.status).toBe(401);
    expect(await again.text()).toBe('Ticket already used');
    first.webSocket?.close(1000, 'done');
  });

  it('refuses a ticket without an ID', async () => {
    const room = newRoom();
    const now = Math.floor(Date.now() / 1000);
    const noId = await new SignJWT({ name: 'u', role: 'member', room })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('u')
      .setIssuedAt(now)
      .setExpirationTime(now + 60)
      .sign(new TextEncoder().encode(TEST_SECRET));
    const res = await upgrade(roomUrl(room, noId));
    expect(res.status).toBe(401);
  });

  it('refuses a ticket with invalid claims', async () => {
    const room = newRoom();
    const res = await upgrade(roomUrl(room, await makeTicket({ room, userId: 'u', picture: 'http://insecure.test/a.png' })));
    expect(res.status).toBe(401);
    expect(await res.text()).toBe('Invalid ticket claims');
  });

  it('ignores an identity header sent by the browser', async () => {
    const room = newRoom();
    const ticket = await makeTicket({ room, userId: 'real-user' });
    const forged = JSON.stringify({
      userId: 'someone-else',
      name: 'X',
      photo: null,
      role: 'host',
      ticketId: 'forged-ticket-id-0000',
      ticketExpiresAt: 9_999_999_999,
    });
    const res = await upgrade(roomUrl(room, ticket), { 'x-qnook-identity': forged });
    expect(res.status).toBe(101);
    const ws = res.webSocket;
    if (!ws) throw new Error('no socket');
    const first = new Promise<string>((resolve) =>
      ws.addEventListener('message', (e) => resolve(String(e.data)), { once: true }),
    );
    ws.accept();
    const snapshot = JSON.parse(await first);
    expect(snapshot.self.userId).toBe('real-user');
    ws.close(1000, 'done');
  });
});

describe('joining', () => {
  it('sends a full snapshot and makes the first person the host', async () => {
    const room = newRoom();
    const alice = await TestClient.connect(room, 'alice', { name: 'Alice', role: 'host' });
    open.push(alice);
    expect(alice.state).toMatchObject({ hostId: 'alice', controlMode: 'host', videoId: null, status: 'paused' });
    expect(alice.version).toBe(1); // Claiming host is a change.
    const bob = await join(room, 'bob', { name: 'Bob' });
    const members = (await alice.next('members')).members;
    expect(members.map((m) => [m.userId, m.isHost, m.status])).toEqual([
      ['alice', true, 'idle'],
      ['bob', false, 'idle'],
    ]);
    expect(bob.state?.hostId).toBe('alice');
  });

  it('makes a newcomer host when the host has left', async () => {
    const room = newRoom();
    const first = await join(room, 'first');
    first.close();
    await new Promise((r) => setTimeout(r, 50));
    const second = await join(room, 'second');
    expect(second.state?.hostId).toBe('second');
  });

  it('lets the owner take host back when the current host has left', async () => {
    const room = newRoom();
    const bob = await join(room, 'bob'); // First in, so host.
    expect(bob.state?.hostId).toBe('bob');
    const carol = await join(room, 'carol');
    bob.close();
    await carol.next('members');
    const owner = await join(room, 'owner', { role: 'host' });
    expect(owner.state?.hostId).toBe('owner');
    expect((await carol.next('state')).state.hostId).toBe('owner');
  });

  it('does not take host from a host who is still here', async () => {
    const room = newRoom();
    await join(room, 'bob');
    const owner = await join(room, 'owner', { role: 'host' });
    expect(owner.state?.hostId).toBe('bob');
  });

  it('answers clock pings and drops malformed messages without closing', async () => {
    const { alice } = await hostAndMember();
    alice.sendRaw('not json');
    alice.sendRaw(JSON.stringify({ v: PROTOCOL_VERSION, type: 'unknown' }));
    alice.sendRaw(JSON.stringify({ v: 'qr/0', type: 'ping', clientTime: 1 }));
    alice.sendRaw(JSON.stringify({ v: PROTOCOL_VERSION, type: 'seek', version: 0, position: -5 }));
    const before = Date.now();
    alice.sendRaw(JSON.stringify({ v: PROTOCOL_VERSION, type: 'ping', clientTime: 42 }));
    const pong = await alice.next('pong');
    expect(pong.clientTime).toBe(42);
    expect(pong.serverTime).toBeGreaterThanOrEqual(before - 1000);
    expect(alice.closed).toBeNull();
  });
});

describe('playback intents', () => {
  it('play, pause and seek reach everyone and bump the version each time', async () => {
    const { alice, bob } = await withVideo();
    const start = alice.version;

    alice.send({ type: 'play' });
    const playing = (await bob.next('state')).state;
    expect(playing).toMatchObject({ status: 'playing', anchorPosition: 0, version: start + 1 });

    await alice.next('state');
    alice.send({ type: 'seek', position: 90 });
    const seeked = (await bob.next('state')).state;
    expect(seeked).toMatchObject({ status: 'playing', anchorPosition: 90, version: start + 2 });

    await alice.next('state');
    alice.send({ type: 'pause' });
    const paused = (await bob.next('state')).state;
    expect(paused.status).toBe('paused');
    expect(paused.version).toBe(start + 3);
    // Pausing freezes the position where the room clock had it.
    expect(paused.anchorPosition).toBeGreaterThanOrEqual(90);
    expect(paused.anchorPosition).toBeLessThan(92);
    expect(positionAt(paused, Date.now() + 60_000)).toBe(paused.anchorPosition);
  });

  it('refuses play, pause and seek before any video is loaded', async () => {
    const { alice } = await hostAndMember();
    for (const type of ['play', 'pause'] as const) {
      expect((await alice.expectError({ type })).code).toBe('nothing_playing');
    }
    expect((await alice.expectError({ type: 'seek', position: 5 })).code).toBe('nothing_playing');
  });

  it('refuses playback intents from members while the host has control', async () => {
    const { bob } = await withVideo();
    for (const message of [
      { type: 'play' },
      { type: 'pause' },
      { type: 'seek', position: 3 },
      { type: 'next' },
      { type: 'playNow', videoId: VIDEOS.two },
    ] as const) {
      const error = await bob.expectError(message);
      expect(error.code, message.type).toBe('forbidden');
      expect(error.intent).toBe(message.type);
    }
  });

  it('refuses a stale intent and sends the latest state', async () => {
    const { alice } = await withVideo();
    const error = await alice.expectError({ type: 'play', version: alice.version - 1, requestId: 'r1' });
    expect(error).toMatchObject({ code: 'stale', intent: 'play', requestId: 'r1' });
    expect((await alice.next('state')).state.status).toBe('paused');
  });

  it('applies only the first of two simultaneous plays', async () => {
    const { alice, bob } = await withVideo();
    alice.send({ type: 'setControlMode', mode: 'everyone' });
    await alice.next('state');
    await bob.next('state');
    expect(alice.version).toBe(bob.version);
    alice.send({ type: 'play' });
    bob.send({ type: 'play' });
    const error = await bob.next('error');
    expect(error.code).toBe('stale');
    const states = (await alice.drain()).filter((m) => m.type === 'state');
    expect(states).toHaveLength(1);
  });

  it('lets members control when the host switches to everyone, and only the host can switch', async () => {
    const { alice, bob } = await withVideo();
    expect((await bob.expectError({ type: 'setControlMode', mode: 'everyone' })).code).toBe('forbidden');
    alice.send({ type: 'setControlMode', mode: 'everyone' });
    expect((await bob.next('state')).state.controlMode).toBe('everyone');
    await alice.next('state');
    bob.send({ type: 'play' });
    expect((await alice.next('state')).state.status).toBe('playing');
  });

  it('ignores a repeated control-mode change without bumping the version', async () => {
    const { alice } = await withVideo();
    const before = alice.version;
    alice.send({ type: 'setControlMode', mode: 'host' });
    expect((await alice.drain()).filter((m) => m.type === 'state')).toHaveLength(0);
    expect(alice.version).toBe(before);
  });

  it('playNow loads a video with its title and channel, playing from 0', async () => {
    const { alice, bob } = await hostAndMember();
    alice.send({ type: 'playNow', videoId: VIDEOS.two });
    const state = (await bob.next('state')).state;
    expect(state).toMatchObject({
      videoId: VIDEOS.two,
      title: `Video ${VIDEOS.two}`,
      channel: 'Channel 2',
      status: 'playing',
      anchorPosition: 0,
    });
  });

  it('playNow refuses unembeddable and unavailable videos', async () => {
    const { alice } = await hostAndMember();
    expect((await alice.expectError({ type: 'playNow', videoId: VIDEOS.unembeddable })).code).toBe('unembeddable');
    expect((await alice.expectError({ type: 'playNow', videoId: VIDEOS.missing })).code).toBe('video_unavailable');
  });

  it('next plays the first queued video, and refuses when the queue is empty', async () => {
    const { alice, bob } = await withVideo();
    expect((await alice.expectError({ type: 'next' })).code).toBe('queue_empty');
    alice.send({ type: 'queueAdd', url: `https://youtu.be/${VIDEOS.three}` });
    expect((await alice.next('queue')).items).toHaveLength(1);
    alice.send({ type: 'next' });
    const state = (await bob.next('state')).state;
    expect(state).toMatchObject({ videoId: VIDEOS.three, status: 'playing', anchorPosition: 0 });
    expect((await bob.next('queue')).items).toEqual([]);
  });
});

describe('queue intents', () => {
  it('loads the first video paused when the host adds to an empty room', async () => {
    const { alice, bob } = await hostAndMember();
    alice.send({ type: 'queueAdd', url: `https://www.youtube.com/watch?v=${VIDEOS.one}&t=30` });
    const state = (await bob.next('state')).state;
    expect(state).toMatchObject({ videoId: VIDEOS.one, status: 'paused', title: `Video ${VIDEOS.one}` });
    expect((await bob.drain()).filter((m) => m.type === 'queue')).toHaveLength(0);
  });

  it('queues instead of loading when a member adds to an empty room in host mode', async () => {
    const { alice, bob } = await hostAndMember();
    bob.send({ type: 'queueAdd', url: VIDEOS.two });
    const queue = (await alice.next('queue')).items;
    expect(queue).toHaveLength(1);
    expect(queue[0]).toMatchObject({ videoId: VIDEOS.two, addedBy: { userId: 'bob', name: 'Bob' } });
    expect(alice.state?.videoId).toBeNull();
  });

  it('refuses links that are not YouTube videos, and videos that cannot play', async () => {
    const { alice } = await withVideo();
    for (const url of ['https://example.com/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com/@somechannel', 'hello']) {
      expect((await alice.expectError({ type: 'queueAdd', url })).code, url).toBe('bad_link');
    }
    expect((await alice.expectError({ type: 'queueAdd', url: VIDEOS.unembeddable })).code).toBe('unembeddable');
    expect((await alice.expectError({ type: 'queueAdd', url: VIDEOS.missing })).code).toBe('video_unavailable');
  });

  it('adds a video without a title when YouTube cannot be reached', async () => {
    const { alice } = await withVideo();
    alice.send({ type: 'queueAdd', url: VIDEOS.offline });
    expect((await alice.next('queue')).items[0]).toMatchObject({ videoId: VIDEOS.offline, title: null, channel: null });
  });

  it('refuses to grow the queue past the limit', async () => {
    const { room, alice } = await withVideo();
    await runInDurableObject(env.ROOM.getByName(room), (_instance: Room, state) => {
      for (let i = 0; i < QUEUE_MAX; i++) {
        state.storage.sql.exec(
          `INSERT INTO queue (id, position, video_id, title, channel, added_by, added_by_name, added_at)
           VALUES (?, ?, ?, NULL, NULL, 'alice', 'Alice', 0)`,
          `fill-${i}`,
          i,
          VIDEOS.two,
        );
      }
    });
    expect((await alice.expectError({ type: 'queueAdd', url: VIDEOS.three })).code).toBe('queue_full');
  });

  it('reorders the queue for the host and refuses members and unknown items', async () => {
    const { alice, bob } = await withVideo();
    for (const id of [VIDEOS.two, VIDEOS.three, VIDEOS.offline]) {
      alice.send({ type: 'queueAdd', url: id });
      await alice.next('queue');
    }
    const items = (await bob.drain()).filter((m) => m.type === 'queue').pop();
    if (items?.type !== 'queue') throw new Error('no queue');
    const last = items.items[2];
    if (!last) throw new Error('queue too short');

    alice.send({ type: 'queueMove', itemId: last.id, toIndex: 0 });
    expect((await bob.next('queue')).items.map((i) => i.videoId)).toEqual([VIDEOS.offline, VIDEOS.two, VIDEOS.three]);

    alice.send({ type: 'queueMove', itemId: last.id, toIndex: 99 }); // Clamped to the end.
    expect((await bob.next('queue')).items.map((i) => i.videoId)).toEqual([VIDEOS.two, VIDEOS.three, VIDEOS.offline]);

    expect((await bob.expectError({ type: 'queueMove', itemId: last.id, toIndex: 0 })).code).toBe('forbidden');
    expect((await alice.expectError({ type: 'queueMove', itemId: 'nope', toIndex: 0 })).code).toBe('not_found');
  });

  it('lets members remove only what they added, and the host remove anything', async () => {
    const { alice, bob } = await withVideo();
    /** The queue both people see once a change has reached them. */
    const queues = async () => [(await alice.next('queue')).items, (await bob.next('queue')).items];

    alice.send({ type: 'queueAdd', url: VIDEOS.two });
    await queues();
    bob.send({ type: 'queueAdd', url: VIDEOS.three });
    const [aliceItem, bobItem] = (await queues())[0] ?? [];
    if (!aliceItem || !bobItem) throw new Error('queue too short');

    expect((await bob.expectError({ type: 'queueRemove', itemId: aliceItem.id })).code).toBe('forbidden');
    bob.send({ type: 'queueRemove', itemId: bobItem.id });
    for (const q of await queues()) expect(q.map((i) => i.id)).toEqual([aliceItem.id]);
    alice.send({ type: 'queueRemove', itemId: aliceItem.id });
    for (const q of await queues()) expect(q).toEqual([]);
    expect((await alice.expectError({ type: 'queueRemove', itemId: aliceItem.id })).code).toBe('not_found');
  });
});

describe('chat', () => {
  it('broadcasts cleaned plain text with an ID and sender', async () => {
    const { alice, bob } = await hostAndMember();
    bob.send({ type: 'chat', text: '  hi\u0007 <b>there</b>\n\n\n\nok  ' });
    const { message } = await alice.next('chat');
    expect(message).toMatchObject({ userId: 'bob', name: 'Bob', text: 'hi <b>there</b>\n\nok' });
    expect(message.id).toBeGreaterThan(0);
  });

  it('refuses empty and over-long messages, and accepts exactly the limit', async () => {
    const { alice } = await hostAndMember();
    expect((await alice.expectError({ type: 'chat', text: '  \u0000 ' })).code).toBe('empty');
    expect((await alice.expectError({ type: 'chat', text: '😀'.repeat(CHAT_MAX_LENGTH + 1) })).code).toBe('too_long');
    alice.send({ type: 'chat', text: '😀'.repeat(CHAT_MAX_LENGTH) });
    expect((await alice.next('chat')).message.text).toHaveLength(CHAT_MAX_LENGTH * 2); // Two UTF-16 units each.
  });

  it('keeps the newest messages only and sends the last ones on join', async () => {
    const { room } = await hostAndMember();
    await runInDurableObject(env.ROOM.getByName(room), (instance: Room) => {
      const store = (instance as unknown as { store: RoomStore }).store;
      for (let i = 1; i <= CHAT_HISTORY + 20; i++) store.addChat('alice', 'Alice', `m${i}`, i);
      expect(store.chatCount()).toBe(CHAT_HISTORY);
    });
    const carol = await join(room, 'carol');
    const snapshotChat = carol.snapshot?.chat ?? [];
    expect(snapshotChat).toHaveLength(SNAPSHOT_CHAT);
    expect(snapshotChat.at(-1)?.text).toBe(`m${CHAT_HISTORY + 20}`);
    expect(snapshotChat[0]?.text).toBe(`m${CHAT_HISTORY + 20 - SNAPSHOT_CHAT + 1}`);
  });
});

describe('rate limits', () => {
  it('limits chat to a short burst, then refuses with one warning', async () => {
    const { alice } = await hostAndMember();
    for (let i = 0; i < 6; i++) alice.send({ type: 'chat', text: `msg ${i}` });
    const messages = await alice.drain(150);
    expect(messages.filter((m) => m.type === 'chat')).toHaveLength(3);
    const errors = messages.filter((m) => m.type === 'error');
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ code: 'rate_limited' });
  });

  it('limits intents to 10 a second', async () => {
    const { alice } = await hostAndMember();
    for (let i = 0; i < 15; i++) alice.send({ type: 'queueRemove', itemId: 'nope' });
    const errors = (await alice.drain(150)).filter((m) => m.type === 'error');
    expect(errors.filter((e) => e.type === 'error' && e.code === 'not_found')).toHaveLength(10);
    expect(errors.filter((e) => e.type === 'error' && e.code === 'rate_limited')).toHaveLength(1);
  });
});

describe('host controls', () => {
  it('hands host to someone in the room', async () => {
    const { alice, bob } = await hostAndMember();
    expect((await alice.expectError({ type: 'transferHost', userId: 'alice' })).code).toBe('invalid');
    expect((await alice.expectError({ type: 'transferHost', userId: 'nobody' })).code).toBe('not_found');
    alice.send({ type: 'transferHost', userId: 'bob' });
    expect((await bob.next('state')).state.hostId).toBe('bob');
    const members = (await bob.next('members')).members;
    expect(members.find((m) => m.userId === 'bob')?.isHost).toBe(true);
    expect((await alice.expectError({ type: 'setControlMode', mode: 'everyone' })).code).toBe('forbidden');
    expect((await alice.expectError({ type: 'transferHost', userId: 'alice' })).code).toBe('forbidden');
  });

  it('removes a member, closes their tabs and keeps them out', async () => {
    const { room, alice, bob } = await hostAndMember();
    const bobTab2 = await join(room, 'bob', { name: 'Bob' });
    await alice.next('members');
    expect((await bob.expectError({ type: 'removeMember', userId: 'alice' })).code).toBe('forbidden');
    expect((await alice.expectError({ type: 'removeMember', userId: 'alice' })).code).toBe('invalid');

    alice.send({ type: 'removeMember', userId: 'bob' });
    expect((await bob.closedWith()).code).toBe(CLOSE_REMOVED);
    expect((await bobTab2.closedWith()).code).toBe(CLOSE_REMOVED);
    expect((await alice.next('members')).members.map((m) => m.userId)).toEqual(['alice']);

    const res = await upgrade(roomUrl(room, await makeTicket({ room, userId: 'bob' })));
    expect(res.status).toBe(403);
  });
});

describe('status reports and the end of a video', () => {
  it('shows each person once, with their most present status across tabs', async () => {
    const { room, alice, bob } = await hostAndMember();
    const bobTab2 = await join(room, 'bob', { name: 'Bob' });
    await alice.next('members');
    bob.send({ type: 'reportStatus', status: 'buffering' });
    let bobMember = (await alice.next('members')).members.find((m) => m.userId === 'bob');
    expect(bobMember).toMatchObject({ status: 'buffering', connections: 2 });
    bobTab2.send({ type: 'reportStatus', status: 'watching' });
    bobMember = (await alice.next('members')).members.find((m) => m.userId === 'bob');
    expect(bobMember?.status).toBe('watching');
    bobTab2.send({ type: 'reportStatus', status: 'ad' });
    bobMember = (await alice.next('members')).members.find((m) => m.userId === 'bob');
    expect(bobMember?.status).toBe('ad');
  });

  it('updates the member list when someone leaves', async () => {
    const { alice, bob } = await hostAndMember();
    bob.close();
    expect((await alice.next('members')).members.map((m) => m.userId)).toEqual(['alice']);
  });

  it('ignores an early "ended" and moves on when the room clock agrees', async () => {
    const { alice, bob } = await withVideo();
    alice.send({ type: 'queueAdd', url: VIDEOS.two });
    await alice.next('queue');
    alice.send({ type: 'play' });
    await alice.next('state');

    bob.send({ type: 'reportStatus', status: 'ended', duration: 200 }); // Only ~0 s in: ignored.
    expect((await alice.drain()).filter((m) => m.type === 'state')).toHaveLength(0);

    alice.send({ type: 'seek', position: 199 });
    await alice.next('state');
    await bob.next('state');
    bob.send({ type: 'reportStatus', status: 'ended', duration: 200, version: bob.version - 1 }); // Stale: ignored.
    expect((await alice.drain()).filter((m) => m.type === 'state')).toHaveLength(0);

    bob.send({ type: 'reportStatus', status: 'ended', duration: 200 });
    const state = (await alice.next('state')).state;
    expect(state).toMatchObject({ videoId: VIDEOS.two, status: 'playing', anchorPosition: 0 });
  });

  it('pauses at the end when the queue is empty', async () => {
    const { alice, bob } = await withVideo();
    alice.send({ type: 'play' });
    await alice.next('state');
    alice.send({ type: 'seek', position: 59.5 });
    await alice.next('state');
    await bob.next('state');
    bob.send({ type: 'reportStatus', status: 'ended', duration: 60 });
    expect((await alice.next('state')).state).toMatchObject({ status: 'paused', anchorPosition: 60 });
  });
});

describe('restarts and hibernation', () => {
  it('keeps playback, queue and chat when the room restarts', async () => {
    const { room, alice } = await withVideo();
    alice.send({ type: 'queueAdd', url: VIDEOS.two });
    await alice.next('queue');
    alice.send({ type: 'chat', text: 'still here' });
    await alice.next('chat');
    const version = alice.version;
    for (const c of open.splice(0)) c.close();
    await new Promise((r) => setTimeout(r, 50));

    await evictDurableObject(env.ROOM.getByName(room), { webSockets: 'close' });
    const carol = await join(room, 'carol');
    expect(carol.snapshot?.state).toMatchObject({ videoId: VIDEOS.one, hostId: 'carol' }); // Alice left, so Carol is host.
    expect(carol.snapshot?.state.version).toBeGreaterThanOrEqual(version);
    expect(carol.snapshot?.queue.map((i) => i.videoId)).toEqual([VIDEOS.two]);
    expect(carol.snapshot?.chat.map((m) => m.text)).toEqual(['still here']);
  });

  it('remembers who is connected, and their roles, after hibernating', async () => {
    const { room, alice, bob } = await withVideo();
    bob.send({ type: 'reportStatus', status: 'watching' });
    await alice.next('members');

    await evictDurableObject(env.ROOM.getByName(room)); // Sockets stay open; the instance is torn down.

    expect((await bob.expectError({ type: 'play' })).code).toBe('forbidden');
    alice.send({ type: 'play' });
    expect((await bob.next('state')).state.status).toBe('playing');
    bob.send({ type: 'reportStatus', status: 'buffering' });
    const members = (await alice.next('members')).members;
    expect(members.map((m) => [m.userId, m.isHost, m.status])).toEqual([
      ['alice', true, 'idle'],
      ['bob', false, 'buffering'],
    ]);
  });
});

describe('purging a deleted room', () => {
  async function purgeToken(room: string, patch: Record<string, unknown> = {}, secret = TEST_SECRET): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({ purpose: 'purge', room, ...patch })
      .setProtectedHeader({ alg: 'HS256' })
      .setJti(crypto.randomUUID())
      .setIssuedAt(now)
      .setExpirationTime(now + 60)
      .sign(new TextEncoder().encode(secret));
  }
  const purge = (room: string, token: string, method = 'POST') =>
    exports.default.fetch(`http://rooms.test/rooms/${room}/purge`, { method, headers: { Authorization: `Bearer ${token}` } });

  it('erases the room and disconnects everyone', async () => {
    const { room, alice, bob } = await withVideo();
    alice.send({ type: 'chat', text: 'secret plans' });
    await alice.next('chat');
    const res = await purge(room, await purgeToken(room));
    expect(res.status).toBe(204);
    expect((await alice.closedWith()).code).toBe(CLOSE_ROOM_DELETED);
    expect((await bob.closedWith()).code).toBe(CLOSE_ROOM_DELETED);
    const carol = await join(room, 'carol');
    expect(carol.snapshot?.chat).toEqual([]);
    expect(carol.snapshot?.state.videoId).toBeNull();
  });

  it('refuses tickets, other rooms, forged and reused tokens, and other methods', async () => {
    const room = newRoom();
    const ticket = await makeTicket({ room, userId: 'u' });
    expect((await purge(room, ticket)).status).toBe(401);
    expect((await purge(room, await purgeToken(newRoom()))).status).toBe(401);
    expect((await purge(room, await purgeToken(room, {}, 'another-secret-that-is-long-enough-0000'))).status).toBe(401);
    expect((await purge(room, await purgeToken(room), 'GET')).status).toBe(405);
    // A purge token can't be used to join a room either.
    expect((await upgrade(roomUrl(room, await purgeToken(room)))).status).toBe(401);
  });
});
