import { describe, expect, it } from 'vitest';
import { PROTOCOL_VERSION, parseClientMessage, parseServerMessage } from '../src/messages';

describe('messages', () => {
  it('parses a valid ping', () => {
    expect(parseClientMessage(JSON.stringify({ v: PROTOCOL_VERSION, type: 'ping', clientTime: 123 }))).toEqual({
      v: PROTOCOL_VERSION,
      type: 'ping',
      clientTime: 123,
    });
  });

  it('rejects junk, unknown types, wrong versions and huge payloads', () => {
    expect(parseClientMessage('not json')).toBeNull();
    expect(parseClientMessage(JSON.stringify({ v: PROTOCOL_VERSION, type: 'nuke' }))).toBeNull();
    expect(parseClientMessage(JSON.stringify({ v: 'qr/0', type: 'ping', clientTime: 1 }))).toBeNull();
    expect(parseClientMessage(JSON.stringify({ v: PROTOCOL_VERSION, type: 'ping', clientTime: -1 }))).toBeNull();
    expect(parseClientMessage('x'.repeat(70 * 1024))).toBeNull();
    expect(parseClientMessage(42)).toBeNull();
  });

  it('parses a valid pong', () => {
    const pong = { v: PROTOCOL_VERSION, type: 'pong', clientTime: 1, serverTime: 2 };
    expect(parseServerMessage(JSON.stringify(pong))).toEqual(pong);
  });
});
