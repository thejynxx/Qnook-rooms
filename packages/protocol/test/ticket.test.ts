import { describe, expect, it } from 'vitest';
import { ticketClaimsSchema } from '../src/ticket';

const claims = { jti: 'a1b2c3d4e5f6a7b8c9d0', sub: 'u1', name: 'Ana', picture: 'https://lh3.example/a.png', room: 'abcdefghij', role: 'member', iat: 1, exp: 61 };

describe('ticket claims', () => {
  it('accepts a normal ticket, with or without a photo', () => {
    expect(ticketClaimsSchema.safeParse(claims).success).toBe(true);
    expect(ticketClaimsSchema.safeParse({ ...claims, picture: null }).success).toBe(true);
    expect(ticketClaimsSchema.safeParse({ ...claims, picture: undefined }).success).toBe(true);
  });

  it('rejects bad rooms, roles, names and non-https photos', () => {
    for (const bad of [
      { room: 'short' },
      { role: 'admin' },
      { name: '   ' },
      { name: 'x'.repeat(81) },
      { picture: 'http://insecure.example/a.png' },
      { picture: 'javascript:alert(1)' },
      { jti: 'short' },
      { jti: undefined },
    ]) {
      expect(ticketClaimsSchema.safeParse({ ...claims, ...bad }).success, JSON.stringify(bad)).toBe(false);
    }
  });
});
