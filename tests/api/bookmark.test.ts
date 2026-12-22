import { createClient } from '@supabase/supabase-js';
import { beforeAll, describe, expect, test } from 'vitest';
import { apiClient } from '../helpers/api-client';
import { signedInOwner, newBook, type Api } from '../helpers/threads';
import { INTRUDER, OWNER, ensureUser } from '../helpers/users';

type Item = { id: string; progress: number | null; chapter: string | null; bookmark: unknown };

async function listed(api: Api, id: string): Promise<Item> {
  const { books } = (await (await api.get('/api/books')).json()) as { books: Item[] };
  return books.find((b) => b.id === id)!;
}

const PAGE_3 = { page: 3, progress: 0.375, chapter: 'Chapter 2' };

beforeAll(async () => {
  await ensureUser(OWNER.email, OWNER.password);
  await ensureUser(INTRUDER.email, INTRUDER.password);
});

describe('bookmark', () => {
  test('requires a session', async () => {
    const id = '00000000-0000-4000-8000-000000000000';
    expect((await apiClient().put(`/api/books/${id}/bookmark`, PAGE_3)).status).toBe(401);
    expect((await apiClient().del(`/api/books/${id}/bookmark`)).status).toBe(401);
  });

  test('is none on a new book, then set, moved and removed, one at a time', async () => {
    const api = await signedInOwner();
    const id = await newBook(api, 'pdf', null, { stored: true });
    const own = async () => ((await (await api.get(`/api/books/${id}`)).json()) as Item).bookmark;
    expect(await own()).toBeNull();
    expect((await listed(api, id)).bookmark).toBeNull();

    expect((await api.put(`/api/books/${id}/bookmark`, PAGE_3)).status).toBe(204);
    const page3 = { location: { page: 3 }, progress: 0.375, chapter: 'Chapter 2' };
    expect(await own()).toEqual(page3);
    expect((await listed(api, id)).bookmark).toEqual(page3);

    // No chapter means none covers the place; the last one's is not kept.
    expect((await api.put(`/api/books/${id}/bookmark`, { cfi: 'epubcfi(/6/4!/4/2/1:0)', progress: 0.5 })).status).toBe(
      204,
    );
    expect(await own()).toEqual({ location: { cfi: 'epubcfi(/6/4!/4/2/1:0)' }, progress: 0.5, chapter: null });

    expect((await api.del(`/api/books/${id}/bookmark`)).status).toBe(204);
    expect(await own()).toBeNull();
    // Removing it again (Undo pressed twice, say) is no error.
    expect((await api.del(`/api/books/${id}/bookmark`)).status).toBe(204);
  });

  test('the auto-saved position and the bookmark do not touch each other', async () => {
    const api = await signedInOwner();
    const id = await newBook(api, 'pdf', null);
    expect((await api.put(`/api/books/${id}/bookmark`, PAGE_3)).status).toBe(204);
    expect((await listed(api, id)).progress).toBeNull();
    expect(await (await api.get(`/api/books/${id}/position`)).json()).toEqual({ location: null });

    const moved = await api.put(`/api/books/${id}/position`, { page: 8, progress: 1, chapter: 'Chapter 9' });
    expect(moved.status).toBe(204);
    expect(await listed(api, id)).toMatchObject({
      progress: 1,
      chapter: 'Chapter 9',
      bookmark: { location: { page: 3 }, progress: 0.375, chapter: 'Chapter 2' },
    });
  });

  test("another user's book is not found, and its bookmark is out of reach", async () => {
    const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
      auth: { persistSession: false },
    });
    const { data: users } = await admin.auth.admin.listUsers({ perPage: 200 });
    const intruderId = users!.users.find((u) => u.email === INTRUDER.email)!.id;
    const { data: book, error } = await admin
      .from('books')
      .insert({
        owner_id: intruderId,
        title: 'Not Yours',
        format: 'pdf',
        storage_path: `${intruderId}/x.pdf`,
        size_bytes: 10,
      })
      .select('id')
      .single();
    expect(error).toBeNull();
    const api = await signedInOwner();
    expect((await api.put(`/api/books/${book!.id}/bookmark`, PAGE_3)).status).toBe(404);
    expect((await api.del(`/api/books/${book!.id}/bookmark`)).status).toBe(404);
    expect((await api.put('/api/books/not-an-id/bookmark', PAGE_3)).status).toBe(404);
    await admin.from('books').delete().eq('id', book!.id);
  });

  test('rejects a place that is malformed, or that does not say how far through the book it is', async () => {
    const api = await signedInOwner();
    const id = await newBook(api, 'pdf', null);
    for (const body of [
      {},
      { page: 3 },
      { page: 0, progress: 0.1 },
      { page: 1.5, progress: 0.1 },
      { cfi: '', progress: 0.1 },
      { page: 3, progress: 1.2 },
      { page: 3, progress: 0.1, chapter: '' },
    ]) {
      expect((await api.put(`/api/books/${id}/bookmark`, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await listed(api, id)).bookmark).toBeNull();
  });
});
