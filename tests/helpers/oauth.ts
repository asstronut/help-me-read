import { createHash, randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { adminClient } from './users';

export const REDIRECT_URI = 'https://client.test.local/callback';

/** A client that sends this access token, as a program holding it would. */
export function clientWithToken(accessToken: string) {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
}

/** Registers an OAuth client by hand, as the owner does for Claude. `remove` also ends its sessions. */
export async function registerClient(name = 'Test client') {
  const { oauth } = adminClient().auth.admin;
  const { data, error } = await oauth.createClient({
    client_name: name,
    redirect_uris: [REDIRECT_URI],
    token_endpoint_auth_method: 'none',
  });
  if (error) throw error;
  const clientId = data!.client_id;
  return { clientId, remove: async () => void (await oauth.deleteClient(clientId)) };
}

/** Starts a sign-in as the client would. The id is what Supabase adds to the consent page's address. */
export async function startAuthorization(clientId: string) {
  const verifier = randomBytes(32).toString('base64url');
  const res = await fetch(
    `${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/oauth/authorize?${new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: REDIRECT_URI,
      state: 'test-state',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    })}`,
    { redirect: 'manual' },
  );
  const authorizationId = new URL(res.headers.get('location')!).searchParams.get('authorization_id')!;
  return { authorizationId, verifier };
}

/**
 * Registers an OAuth client, lets the user allow it, and returns the tokens it gets: the kind
 * Claude holds.
 */
export async function oauthAccessToken(user: { email: string; password: string }) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const { clientId, remove } = await registerClient();
  const { authorizationId, verifier } = await startAuthorization(clientId);

  const session = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const signedIn = await session.auth.signInWithPassword(user);
  if (signedIn.error) throw signedIn.error;
  // Reading the details ties the request to the signed-in user, which approving needs.
  const details = await session.auth.oauth.getAuthorizationDetails(authorizationId);
  if (details.error) throw details.error;
  const approved = await session.auth.oauth.approveAuthorization(authorizationId, { skipBrowserRedirect: true });
  if (approved.error) throw approved.error;

  const res = await fetch(`${url}/auth/v1/oauth/token`, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientId,
      code: new URL(approved.data!.redirect_url).searchParams.get('code')!,
      redirect_uri: REDIRECT_URI,
      code_verifier: verifier,
    }),
  });
  if (!res.ok) throw new Error(`Token request failed: ${res.status} ${await res.text()}`);
  const { access_token: accessToken, refresh_token: refreshToken } = (await res.json()) as {
    access_token: string;
    refresh_token: string;
  };
  /** Asks for new tokens, as Claude does when the hour is over. */
  const refresh = () =>
    fetch(`${url}/auth/v1/oauth/token`, {
      method: 'POST',
      body: new URLSearchParams({ grant_type: 'refresh_token', client_id: clientId, refresh_token: refreshToken }),
    });
  /** Takes the permission back as the user, but keeps the client. */
  const revoke = async () => {
    const { error } = await session.auth.oauth.revokeGrant({ clientId });
    if (error) throw error;
  };
  return { accessToken, refresh, revoke, remove };
}
