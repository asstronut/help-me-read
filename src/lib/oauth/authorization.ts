import { isAuthError } from '@supabase/supabase-js';

export const CONSENT_PATH = '/oauth/consent';

/** The query parameter Supabase adds to the consent page's address: which request is being answered. */
export const AUTHORIZATION_PARAM = 'authorization_id';

/**
 * The id of a sign-in request, or null when it is missing or malformed. The Supabase client puts it
 * into a URL path as it is, so nothing but a plain id may get through.
 */
export function parseAuthorizationId(value: unknown): string | null {
  return typeof value === 'string' && /^[a-z0-9_-]{1,128}$/i.test(value) ? value : null;
}

export const consentUrl = (authorizationId: string) =>
  `${CONSENT_PATH}?${new URLSearchParams({ [AUTHORIZATION_PARAM]: authorizationId })}`;

/** True when Supabase refused the request itself: unknown, expired, or already answered. */
export const isDeadAuthorization = (error: unknown) =>
  isAuthError(error) && (error.status === 400 || error.status === 404);
