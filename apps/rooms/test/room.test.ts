import { exports } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { PROTOCOL_VERSION, parseServerMessage } from '@qnook-rooms/protocol';

function nextMessage(ws: WebSocket): Promise<string> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('no message within 2 s')), 2000);
    ws.addEventListener(
      'message',
      (event) => {
        clearTimeout(timer);
        resolve(typeof event.data === 'string' ? event.data : '');
      },
      { once: true },
    );
  });
}

async function connect(slug: string): Promise<WebSocket> {
  const res = await exports.default.fetch(`http://rooms.test/rooms/${slug}`, { headers: { Upgrade: 'websocket' } });
  expect(res.status).toBe(101);
  const ws = res.webSocket;
  if (!ws) throw new Error('no WebSocket in response');
  ws.accept();
  return ws;
}

describe('room server', () => {
  it('reports health', async () => {
    const res = await exports.default.fetch('http://rooms.test/health');
    expect(await res.json()).toEqual({ ok: true, protocol: PROTOCOL_VERSION });
  });

  it('refuses bad room links and plain requests', async () => {
    expect((await exports.default.fetch('http://rooms.test/rooms/short')).status).toBe(404);
    expect((await exports.default.fetch('http://rooms.test/rooms/abcdefghij')).status).toBe(426);
    expect((await exports.default.fetch('http://rooms.test/nope')).status).toBe(404);
  });

  it('answers a clock ping with the server time', async () => {
    const ws = await connect('abcdefghij');
    const before = Date.now();
    ws.send(JSON.stringify({ v: PROTOCOL_VERSION, type: 'ping', clientTime: 1234 }));
    const pong = parseServerMessage(await nextMessage(ws));
    expect(pong?.type).toBe('pong');
    expect(pong?.clientTime).toBe(1234);
    expect(pong && 'serverTime' in pong ? pong.serverTime : 0).toBeGreaterThanOrEqual(before - 1000);
    ws.close(1000, 'done');
  });

  it('ignores malformed messages and keeps the connection open', async () => {
    const ws = await connect('klmnopqrst');
    ws.send('not json');
    ws.send(JSON.stringify({ v: PROTOCOL_VERSION, type: 'unknown' }));
    ws.send(JSON.stringify({ v: PROTOCOL_VERSION, type: 'ping', clientTime: 5 }));
    const pong = parseServerMessage(await nextMessage(ws));
    expect(pong?.clientTime).toBe(5);
    ws.close(1000, 'done');
  });
});
