import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { clientWithToken, oauthAccessToken } from '../helpers/oauth';
import { PDF_SEGMENTS, createThread, newBook, selection, signedInOwner, type Api } from '../helpers/threads';
import { OWNER, adminClient, ensureUser, userId } from '../helpers/users';

const READABLE = ['books', 'highlights', 'messages', 'reading_events', 'segments', 'threads', 'vocab_entries'];
const HIDDEN = ['bookmarks', 'reading_positions', 'settings', 'usage_events'];
const DENIED = '42501'; // insufficient_privilege, also what a refused row-level security check gives

/** Every table the Data API serves, so that a table added later has to be put in a list above. */
async function servedTables(): Promise<string[]> {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/`, {
    headers: { apikey: key, authorization: `Bearer ${key}` },
  });
  const { paths } = (await res.json()) as { paths: Record<string, unknown> };
  return Object.keys(paths)
    .filter((p) => p !== '/' && !p.startsWith('/rpc/'))
    .map((p) => p.slice(1))
    .sort();
}

let api: Api;
let ownerId: string;
let bookId: string;
let token: Awaited<ReturnType<typeof oauthAccessToken>>;
let oauth: ReturnType<typeof clientWithToken>;

/** How many of the owner's rows a table holds, whoever may see them. */
async function rowCount(table: string): Promise<number> {
  const { count, error } = await adminClient()
    .from(table)
    .select('*', { count: 'exact', head: true })
    .eq('owner_id', ownerId);
  expect(error).toBeNull();
  return count!;
}

beforeAll(async () => {
  await ensureUser(OWNER.email, OWNER.password);
  ownerId = await userId(OWNER.email);
  api = await signedInOwner();

  // At least one row of the owner's in every table.
  bookId = await newBook(api, 'pdf', PDF_SEGMENTS, { stored: true });
  const steep = selection(bookId, 0, 'steep', 'She sat on the bank. The bank was ');
  const { threadId } = await createThread(api, { bookId, action: 'define', selection: steep, scope: 'page' });
  expect((await api.post('/api/vocab', { bookId, selection: steep })).status).toBe(201);
  expect((await api.put(`/api/books/${bookId}/position`, { page: 2, progress: 0.5 })).status).toBe(204);
  expect((await api.put(`/api/books/${bookId}/bookmark`, { page: 1, progress: 0.3 })).status).toBe(204);
  const admin = adminClient();
  for (const [table, row] of [
    ['messages', { thread_id: threadId, role: 'assistant', content: 'Rising sharply.' }],
    ['usage_events', { model_id: 'test' }],
  ] as const) {
    expect((await admin.from(table).insert({ owner_id: ownerId, ...row })).error).toBeNull();
  }
  expect(
    (await admin.from('settings').upsert({ owner_id: ownerId }, { ignoreDuplicates: true })).error,
  ).toBeNull();

  token = await oauthAccessToken(OWNER);
  oauth = clientWithToken(token.accessToken);
});

afterAll(async () => {
  await token?.remove();
});

describe('an OAuth token', () => {
  test('has a rule for every table', async () => {
    expect(await servedTables()).toEqual([...READABLE, ...HIDDEN].sort());
  });

  test.each(READABLE)('reads %s', async (table) => {
    const { data, error } = await oauth.from(table).select('owner_id').limit(5);
    expect(error).toBeNull();
    expect(data!.length).toBeGreaterThan(0);
  });

  test.each(HIDDEN)('sees nothing in %s', async (table) => {
    expect(await rowCount(table)).toBeGreaterThan(0);
    const { data, error } = await oauth.from(table).select('owner_id');
    expect(error).toBeNull();
    expect(data).toEqual([]);
  });

  test.each([...READABLE, ...HIDDEN])('cannot write to %s', async (table) => {
    const before = await rowCount(table);
    expect(before).toBeGreaterThan(0);

    // The check on who may insert comes before the check for missing columns.
    const inserted = await oauth.from(table).insert({ owner_id: ownerId });
    expect(inserted.error?.code).toBe(DENIED);

    for (const write of [
      oauth.from(table).update({ owner_id: ownerId }).eq('owner_id', ownerId).select('owner_id'),
      oauth.from(table).delete().eq('owner_id', ownerId).select('owner_id'),
    ]) {
      const { data, error } = await write;
      if (error) expect(error.code).toBe(DENIED);
      else expect(data).toEqual([]);
    }
    expect(await rowCount(table)).toBe(before);
  });

  test('cannot list, read, add or delete book files', async () => {
    const { data: book } = await adminClient().from('books').select('storage_path').eq('id', bookId).single();
    const path = book!.storage_path as string;
    const files = oauth.storage.from('books');
    expect((await files.list(ownerId)).data ?? []).toEqual([]);
    expect((await files.download(path)).error).not.toBeNull();
    expect((await files.createSignedUrl(path, 60)).error).not.toBeNull();
    const added = await files.upload(`${ownerId}/oauth.pdf`, 'x', { contentType: 'application/pdf' });
    expect(added.error).not.toBeNull();
    await files.remove([path]);
    expect((await adminClient().storage.from('books').download(path)).error).toBeNull();
  });
});

describe("the account behind an OAuth token (settings in supabase/config.toml, by hand in production)", () => {
  // Its own user, so a failure here cannot lock the other tests out.
  const user = { email: 'oauth-account@test.local', password: 'oauth-account-1' };

  test('cannot be taken over through a new password, email, phone, passkey or linked account', async () => {
    await ensureUser(user.email, user.password);
    const { accessToken, remove } = await oauthAccessToken(user);
    const call = async (method: string, path: string, body?: Record<string, string>) => {
      const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1${path}`, {
        method,
        headers: {
          apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
          authorization: `Bearer ${accessToken}`,
          'content-type': 'application/json',
        },
        body: body && JSON.stringify(body),
      });
      return (await res.json()) as { error_code?: string };
    };
    const update = (body: Record<string, string>) => call('PUT', '/user', body);
    const visitor = () =>
      createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
        auth: { persistSession: false },
      }).auth;
    const signIn = async (email: string, password: string) =>
      (await visitor().signInWithPassword({ email, password })).error;

    expect((await update({ password: 'taken-over-1' })).error_code).toBe('current_password_required');
    // An email change waits until it is confirmed from the current address too.
    await update({ email: 'thief@test.local' });
    // Supabase does let the token set a phone number, so signing in by phone has to stay off.
    const phone = '15550100199';
    await update({ phone });
    expect((await visitor().signInWithOtp({ phone })).error).not.toBeNull();
    expect((await visitor().signInWithPassword({ phone, password: user.password })).error).not.toBeNull();
    expect((await call('POST', '/passkeys/registration/options', {})).error_code).toBe('passkey_disabled');
    expect((await call('GET', '/user/identities/authorize?provider=google')).error_code).toBe(
      'manual_linking_disabled',
    );

    expect(await signIn(user.email, 'taken-over-1')).not.toBeNull();
    expect(await signIn('thief@test.local', user.password)).not.toBeNull();
    expect(await signIn(user.email, user.password)).toBeNull();

    await remove();
    await adminClient().auth.admin.deleteUser(await userId(user.email));
  });
});
