// Walks two pretend people (Alice, the host, and Bob) through a room on your local room server,
// printing what each of them sees. Start the room server first with `npm run dev:rooms`.
//
//   npm run demo:rooms
//
// Reads ROOM_TICKET_SECRET from apps/rooms/.dev.vars, the same secret the room server uses.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SignJWT } from 'jose';

const HOST = process.env.ROOMS_URL ?? 'ws://localhost:8787';
const V = 'qr/1';
const SONG = 'dQw4w9WgXcQ';
const ZOO = 'jNQXAC9IVRw';

const here = dirname(fileURLToPath(import.meta.url));
const devVars = join(here, '..', '.dev.vars');

function readSecret() {
  let text;
  try {
    text = readFileSync(devVars, 'utf8');
  } catch {
    console.error(`No ${devVars} file. Copy .dev.vars.example to .dev.vars in apps/rooms, then restart npm run dev:rooms.`);
    process.exit(1);
  }
  const match = /^ROOM_TICKET_SECRET=(.+)$/m.exec(text);
  if (!match) {
    console.error(`ROOM_TICKET_SECRET is missing from ${devVars}.`);
    process.exit(1);
  }
  return match[1].trim();
}

const secret = new TextEncoder().encode(readSecret());
const room = Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const step = (text) => console.log(`\n\x1b[1m▶ ${text}\x1b[0m`);

function describe(message) {
  switch (message.type) {
    case 'state': {
      const s = message.state;
      const what = s.videoId ? `"${s.title ?? s.videoId}"` : 'nothing';
      return `room is ${s.status} ${what} at ${s.anchorPosition.toFixed(1)} s (version ${s.version}, control: ${s.controlMode})`;
    }
    case 'queue':
      return `queue: ${message.items.length === 0 ? 'empty' : message.items.map((i) => `"${i.title ?? i.videoId}"`).join(', ')}`;
    case 'chat':
      return `chat from ${message.message.name}: ${message.message.text}`;
    case 'members':
      return `people here: ${message.members.map((m) => `${m.name}${m.isHost ? ' (host)' : ''} [${m.status}]`).join(', ')}`;
    case 'error':
      return `\x1b[31mrefused ${message.intent}: ${message.code} – ${message.message}\x1b[0m`;
    case 'pong':
      return `clock ping answered (server time ${message.serverTime})`;
    case 'snapshot':
      return `joined; host is ${message.state.hostId}, ${message.members.length} here, version ${message.state.version}`;
    default:
      return JSON.stringify(message);
  }
}

class Person {
  constructor(name, role) {
    this.name = name;
    this.role = role;
    this.version = 0;
  }

  async join() {
    const now = Math.floor(Date.now() / 1000);
    const ticket = await new SignJWT({ name: this.name, role: this.role, room })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(this.name.toLowerCase())
      .setJti(crypto.randomUUID())
      .setIssuedAt(now)
      .setExpirationTime(now + 60)
      .sign(secret);
    this.ws = new WebSocket(`${HOST}/rooms/${room}?ticket=${ticket}`);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', () => reject(new Error(`Could not reach the room server at ${HOST}`)), {
        once: true,
      });
    });
    this.ws.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data));
      if (message.type === 'state' || message.type === 'snapshot') this.version = message.state.version;
      console.log(`  ${this.name.padEnd(5)} sees ${describe(message)}`);
    });
    this.ws.addEventListener('close', (event) => console.log(`  ${this.name.padEnd(5)} disconnected (${event.code})`));
    await sleep(300);
  }

  send(intent) {
    this.ws.send(JSON.stringify({ v: V, version: this.version, ...intent }));
  }
}

async function main() {
  console.log(`Room ${room} on ${HOST}`);
  const alice = new Person('Alice', 'host');
  const bob = new Person('Bob', 'member');

  step('Alice, who owns the room, joins. The first person in becomes host.');
  await alice.join();

  step('Bob joins with the link.');
  await bob.join();

  step('Alice checks the clock: the room server stamps its time on her ping.');
  alice.ws.send(JSON.stringify({ v: V, type: 'ping', clientTime: Date.now() }));
  await sleep(300);

  step('Alice pastes a YouTube link. The room looks up the title and loads it, paused.');
  alice.send({ type: 'queueAdd', url: `https://www.youtube.com/watch?v=${SONG}` });
  await sleep(2500);

  step('Alice presses play. Both of them get the same state.');
  alice.send({ type: 'play' });
  await sleep(500);

  step('Bob tries to pause. Only the host controls playback, so it is refused.');
  bob.send({ type: 'pause' });
  await sleep(400);

  step('Alice lets everyone control. Now Bob can pause.');
  alice.send({ type: 'setControlMode', mode: 'everyone' });
  await sleep(400);
  bob.send({ type: 'pause' });
  await sleep(400);

  step('Bob seeks using an old version number. The room refuses it and sends him the latest state.');
  bob.send({ type: 'seek', position: 60, version: Math.max(0, bob.version - 1) });
  await sleep(400);

  step('Bob adds a second video to the queue, then says hi.');
  bob.send({ type: 'queueAdd', url: `https://youtu.be/${ZOO}` });
  await sleep(2500);
  bob.send({ type: 'chat', text: 'hi Alice! queued the first ever YouTube video' });
  await sleep(400);

  step('Alice skips to the next video in the queue.');
  alice.send({ type: 'next' });
  await sleep(500);

  step('Bob reports that his player is buffering. The people list shows it.');
  bob.send({ type: 'reportStatus', status: 'buffering' });
  await sleep(400);

  step('Bob sends 6 chat messages at once. A few get through; the rest are refused.');
  for (let i = 1; i <= 6; i++) bob.send({ type: 'chat', text: `spam ${i}` });
  await sleep(600);

  step('Alice removes Bob from the room. His connection closes and he can’t rejoin.');
  alice.send({ type: 'removeMember', userId: 'bob' });
  await sleep(500);
  try {
    await new Person('Bob', 'member').join();
    console.log('  \x1b[31mBob got back in, which should not happen\x1b[0m');
  } catch {
    console.log('  Bob   tries to come back with a fresh ticket: refused');
  }

  alice.ws.close(1000, 'done');
  await sleep(200);
  console.log('\nDone. Run it again for a fresh room.');
}

main().catch((error) => {
  console.error(`\n${error.message}\nIs the room server running? Start it with: npm run dev:rooms`);
  process.exit(1);
});
