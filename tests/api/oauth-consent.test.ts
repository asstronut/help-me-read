import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { apiClient } from '../helpers/api-client';
import { REDIRECT_URI, registerClient, startAuthorization } from '../helpers/oauth';
import { signedInOwner, type Api } from '../helpers/threads';
import { INTRUDER, OWNER, ensureUser, sessionCookieHeader } from '../helpers/users';

const ROUTE = '/api/oauth/consent';

let api: Api;
let client: Awaited<ReturnType<typeof registerClient>>;

/** A new request the owner has seen on the consent page, which ties it to them. */
async function seenRequest(): Promise<string> {
  const { authorizationId } = await startAuthorization(client.clientId);
  const page = await api.get(`/oauth/consent?authorization_id=${authorizationId}`);
  expect(page.status).toBe(200);
  return authorizationId;
}

beforeAll(async () => {
  await ensureUser(OWNER.email, OWNER.password);
  await ensureUser(INTRUDER.email, INTRUDER.password);
  api = await signedInOwner();
  client = await registerClient();
});

afterAll(async () => {
  await client?.remove();
});

describe('answering a sign-in request', () => {
  test('without a session is 401, and another email is 403', async () => {
    const { authorizationId } = await startAuthorization(client.clientId);
    const body = { authorizationId, allow: true };
    expect((await apiClient().post(ROUTE, body)).status).toBe(401);
    const cookie = await sessionCookieHeader(INTRUDER.email, INTRUDER.password);
    expect((await apiClient().post(ROUTE, body, { cookie })).status).toBe(403);
  });

  test('refuses an answer that is not one', async () => {
    const authorizationId = await seenRequest();
    for (const body of [null, {}, { authorizationId }, { authorizationId, allow: 'yes' }, { allow: true }]) {
      expect((await api.post(ROUTE, body)).status).toBe(400);
    }
    // The id becomes part of a URL path, so it must not be able to point elsewhere.
    expect((await api.post(ROUTE, { authorizationId: '../../user', allow: true })).status).toBe(400);
  });

  test('Deny sends the program an error and no code; the link is then used up', async () => {
    const authorizationId = await seenRequest();
    const res = await api.post(ROUTE, { authorizationId, allow: false });
    expect(res.status).toBe(200);
    const url = new URL(((await res.json()) as { redirectUrl: string }).redirectUrl);
    expect(url.origin + url.pathname).toBe(REDIRECT_URI);
    expect(url.searchParams.get('error')).toBe('access_denied');
    expect(url.searchParams.has('code')).toBe(false);
    expect((await api.post(ROUTE, { authorizationId, allow: true })).status).toBe(410);
  });

  test('an unknown request is 410', async () => {
    expect((await api.post(ROUTE, { authorizationId: 'no-such-request', allow: true })).status).toBe(410);
  });

  test('Allow sends the program a code and its own state', async () => {
    const authorizationId = await seenRequest();
    const res = await api.post(ROUTE, { authorizationId, allow: true });
    expect(res.status).toBe(200);
    const url = new URL(((await res.json()) as { redirectUrl: string }).redirectUrl);
    expect(url.origin + url.pathname).toBe(REDIRECT_URI);
    expect(url.searchParams.get('code')).toBeTruthy();
    expect(url.searchParams.get('state')).toBe('test-state');
  });
});

test('the consent page cannot be shown inside another site', async () => {
  const page = await api.get('/oauth/consent');
  expect(page.headers.get('content-security-policy')).toBe("frame-ancestors 'none'");
  expect(page.headers.get('x-frame-options')).toBe('DENY');
});

test('signed out, only the request id is passed on to the login page', async () => {
  const visit = async (query: string) =>
    new URL((await apiClient().get(`/oauth/consent?${query}`)).headers.get('location')!, 'http://app.test');
  const login = await visit('authorization_id=abc123&next=https%3A%2F%2Fevil.test');
  expect(login.pathname + login.search).toBe('/login?authorization_id=abc123');
  const malformed = await visit('authorization_id=%2F%2Fevil.test');
  expect(malformed.pathname + malformed.search).toBe('/login');
});
