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

describe('intents', () => {
  const base = { v: PROTOCOL_VERSION, version: 3 };
  const valid = [
    { type: 'play' },
    { type: 'pause' },
    { type: 'seek', position: 12.5 },
    { type: 'next' },
    { type: 'playNow', videoId: 'dQw4w9WgXcQ' },
    { type: 'queueAdd', url: 'https://youtu.be/dQw4w9WgXcQ' },
    { type: 'queueMove', itemId: 'a', toIndex: 0 },
    { type: 'queueRemove', itemId: 'a' },
    { type: 'chat', text: 'hi' },
    { type: 'setControlMode', mode: 'everyone' },
    { type: 'transferHost', userId: 'u2' },
    { type: 'removeMember', userId: 'u2' },
    { type: 'reportStatus', status: 'ended', duration: 212 },
  ];

  it('accepts every intent with a version', () => {
    for (const intent of valid) {
      expect(parseClientMessage(JSON.stringify({ ...base, ...intent })), intent.type).not.toBeNull();
    }
  });

  it('requires a version on every intent', () => {
    for (const intent of valid) {
      expect(parseClientMessage(JSON.stringify({ v: PROTOCOL_VERSION, ...intent })), intent.type).toBeNull();
    }
  });

  it('rejects out-of-range values', () => {
    const bad = [
      { type: 'seek', position: -1 },
      { type: 'seek', position: 90_000 },
      { type: 'playNow', videoId: 'short' },
      { type: 'queueMove', itemId: 'a', toIndex: -1 },
      { type: 'queueMove', itemId: 'a', toIndex: 1.5 },
      { type: 'chat', text: 'x'.repeat(2001) },
      { type: 'setControlMode', mode: 'anyone' },
      { type: 'reportStatus', status: 'sleeping' },
      { type: 'reportStatus', status: 'ended', duration: 0 },
    ];
    for (const intent of bad) {
      expect(parseClientMessage(JSON.stringify({ ...base, ...intent })), JSON.stringify(intent)).toBeNull();
    }
  });
});
