import type { Adapter, AdapterAccount } from 'next-auth/adapters';

/**
 * Wraps an Auth.js adapter so linked accounts are stored without Google's tokens. This app never
 * calls Google's APIs, so it keeps only which Google account belongs to which user.
 */
export function withoutProviderTokens<A extends Adapter>(adapter: A): A {
  const linkAccount = adapter.linkAccount?.bind(adapter);
  if (!linkAccount) return adapter;
  adapter.linkAccount = (account: AdapterAccount) =>
    linkAccount({
      ...account,
      access_token: undefined,
      refresh_token: undefined,
      id_token: undefined,
      expires_at: undefined,
      token_type: undefined,
      scope: undefined,
      session_state: undefined,
    });
  return adapter;
}
