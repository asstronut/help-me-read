import { createClient, isAuthError, type SupabaseClient } from '@supabase/supabase-js';
import { isAllowedEmail } from '@/lib/auth/allowed-email';
import type { Database } from '@/lib/supabase/database.types';

const MCP_PATH = '/api/mcp';

/**
 * What the MCP server is and who signs people in to it (RFC 9728). Claude finds it from the 401 below,
 * and checks that `resource` is the address the connector was added with.
 */
export const protectedResourceMetadata = (req: Request) => ({
  resource: new URL(MCP_PATH, req.url).href,
  resource_name: 'Help Me Read',
  authorization_servers: [`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1`],
  bearer_methods_supported: ['header'],
});

/** The answer that makes a client sign in: it says where the metadata above is. */
function signInFirst(req: Request, message: string, tokenRefused: boolean): Response {
  const metadataUrl = new URL(`${MCP_PATH}/oauth-protected-resource`, req.url).href;
  const challenge = `Bearer ${tokenRefused ? 'error="invalid_token", ' : ''}resource_metadata="${metadataUrl}"`;
  return Response.json({ message }, { status: 401, headers: { 'WWW-Authenticate': challenge } });
}

/**
 * `requireUser` for a program: the access token comes in a header in place of cookies. Returns a client
 * that reads as the token's user, or throws a 401, 403 or 503 Response.
 * Supabase Auth is asked every time, because the Data API accepts a revoked token until it expires.
 */
export async function requireTokenUser(req: Request): Promise<SupabaseClient<Database>> {
  const token = /^Bearer +([\w.~+/=-]+)$/i.exec(req.headers.get('authorization') ?? '')?.[1];
  if (!token) throw signInFirst(req, 'Not signed in', false);

  const supabase = createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    },
  );
  const { data, error } = await supabase.auth.getUser(token);
  if (error) {
    // Only a refusal means the token is bad. After an outage or a rate limit, signing in again won't help.
    const status = (isAuthError(error) && error.status) || 0;
    if (status >= 400 && status < 500 && status !== 429) {
      throw signInFirst(req, 'The access token is not valid', true);
    }
    console.error('Checking an MCP access token failed', error);
    throw Response.json({ message: 'Sign-in could not be checked. Try again.' }, { status: 503 });
  }
  if (!isAllowedEmail(data.user.email)) {
    throw Response.json({ message: 'This app is private' }, { status: 403 });
  }
  return supabase;
}
