import { createHash, randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { adminClient } from './users';

const REDIRECT_URI = 'https://client.test.local/callback';

/** A client that sends this access token, as a program holding it would. */
export function clientWithToken(accessToken: string) {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
}

/**
 * Registers an OAuth client, lets the user allow it, and returns the access token it gets: the
 * kind Claude holds. `remove` deletes the client and with it the token's session.
 */
export async function oauthAccessToken(user: { email: string; password: string }) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const admin = adminClient();
  const registered = await admin.auth.admin.oauth.createClient({
    client_name: 'Test client',
    redirect_uris: [REDIRECT_URI],
    token_endpoint_auth_method: 'none',
  });
  if (registered.error) throw registered.error;
  const clientId = registered.data!.client_id;

  const verifier = randomBytes(32).toString('base64url');
  const authorize = await fetch(
    `${url}/auth/v1/oauth/authorize?${new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: REDIRECT_URI,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    })}`,
    { redirect: 'manual' },
  );
  const authorizationId = new URL(authorize.headers.get('location')!).searchParams.get('authorization_id')!;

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
  const { access_token: accessToken } = (await res.json()) as { access_token: string };
  return { accessToken, remove: async () => void (await admin.auth.admin.oauth.deleteClient(clientId)) };
}
