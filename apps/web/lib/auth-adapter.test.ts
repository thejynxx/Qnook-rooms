import type { Adapter, AdapterAccount } from 'next-auth/adapters';
import { describe, expect, it } from 'vitest';
import { withoutProviderTokens } from './auth-adapter';

describe('withoutProviderTokens', () => {
  it('stores which Google account is linked, but none of Google’s tokens', async () => {
    const stored: AdapterAccount[] = [];
    const adapter = withoutProviderTokens({
      linkAccount: async (account: AdapterAccount) => {
        stored.push(account);
      },
    } as Adapter);
    await adapter.linkAccount?.({
      userId: 'u1',
      type: 'oidc',
      provider: 'google',
      providerAccountId: '1234',
      access_token: 'ya29.secret',
      refresh_token: '1//secret',
      id_token: 'eyJ.secret',
      expires_at: 123,
      token_type: 'bearer',
      scope: 'openid email profile',
    });
    expect(stored).toHaveLength(1);
    const saved = stored[0]!;
    expect(saved).toMatchObject({ userId: 'u1', provider: 'google', providerAccountId: '1234', type: 'oidc' });
    for (const key of ['access_token', 'refresh_token', 'id_token', 'expires_at', 'token_type', 'scope']) {
      expect(saved[key as keyof AdapterAccount], key).toBeUndefined();
    }
  });
});
