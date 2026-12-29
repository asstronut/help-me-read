import { createClient } from '@supabase/supabase-js';
import { beforeAll, describe, expect, test } from 'vitest';
import { apiClient } from '../helpers/api-client';
import { INTRUDER, OWNER, ensureUser, userId } from '../helpers/users';

type ListItem = {
  id: string;
  lastOpenedAt: string | null;
  progress: number | null;
  chapter: string | null;
};

async function signedIn(user: { email: string; password: string }) {
  const api = apiClient();
  expect((await api.login(user.email, user.password)).status).toBe(200);
  return api;
}

async function newBook(api: ReturnType<typeof apiClient>, title: string): Promise<string> {
  const res = await api.post('/api/books', { title, author: null, format: 'pdf', sizeBytes: 1234 });
  expect(res.status).toBe(201);
  return (await res.json()).bookId;
}

beforeAll(async () => {
  await ensureUser(OWNER.email, OWNER.password);
  await ensureUser(INTRUDER.email, INTRUDER.password);
});

describe('reading position', () => {
  test('requires a session', async () => {
    const id = '00000000-0000-4000-8000-000000000000';
    expect((await apiClient().get(`/api/books/${id}/position`)).status).toBe(401);
    expect((await apiClient().put(`/api/books/${id}/position`, { page: 1 })).status).toBe(401);
  });

  test('is null before anything is saved, then returns what was saved', async () => {
    const api = await signedIn(OWNER);
    const id = await newBook(api, 'Position Book');
    expect(await (await api.get(`/api/books/${id}/position`)).json()).toEqual({ location: null });

    expect((await api.put(`/api/books/${id}/position`, { page: 2 })).status).toBe(204);
    expect(await (await api.get(`/api/books/${id}/position`)).json()).toEqual({
      location: { page: 2 },
    });

    expect((await api.put(`/api/books/${id}/position`, { cfi: 'epubcfi(/6/4!/4/2)' })).status).toBe(
      204,
    );
    expect(await (await api.get(`/api/books/${id}/position`)).json()).toEqual({
      location: { cfi: 'epubcfi(/6/4!/4/2)' },
    });
  });

  test('saving a position moves the book to the top of the library', async () => {
    const api = await signedIn(OWNER);
    const a = await newBook(api, 'Position A');
    await newBook(api, 'Position B');

    expect((await api.put(`/api/books/${a}/position`, { page: 1 })).status).toBe(204);
    const { books } = (await (await api.get('/api/books')).json()) as { books: ListItem[] };
    expect(books[0].id).toBe(a);
    expect(books[0].lastOpenedAt).not.toBeNull();
  });

  test("another user's book is not found", async () => {
    const admin = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
      { auth: { persistSession: false } },
    );
    const { data: users } = await admin.auth.admin.listUsers({ perPage: 200 });
    const intruderId = users!.users.find((u) => u.email === INTRUDER.email)!.id;
    const { data: row, error } = await admin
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

    const api = await signedIn(OWNER);
    expect((await api.put(`/api/books/${row!.id}/position`, { page: 3 })).status).toBe(404);
    expect((await api.get(`/api/books/${row!.id}/position`)).status).toBe(404);
    await admin.from('books').delete().eq('id', row!.id);
  });

  test('rejects a malformed location', async () => {
    const api = await signedIn(OWNER);
    const id = await newBook(api, 'Bad Position');
    for (const body of [{ page: 'x' }, { page: 0 }, { page: 1.5 }, {}, { cfi: '' }]) {
      expect((await api.put(`/api/books/${id}/position`, body)).status).toBe(400);
    }
  });

  test('progress saved with a position is listed with the book, and a new book has none', async () => {
    const api = await signedIn(OWNER);
    const id = await newBook(api, 'Progress Book');
    const listed = async () =>
      ((await (await api.get('/api/books')).json()) as { books: ListItem[] }).books.find((b) => b.id === id)!;
    expect((await listed()).progress).toBeNull();

    expect((await api.put(`/api/books/${id}/position`, { page: 3, progress: 0.375 })).status).toBe(204);
    expect((await listed()).progress).toBeCloseTo(0.375, 5);
    // The progress is not part of the location.
    expect(await (await api.get(`/api/books/${id}/position`)).json()).toEqual({ location: { page: 3 } });

    // A position without progress keeps the last one.
    expect((await api.put(`/api/books/${id}/position`, { cfi: 'epubcfi(/6/2!/4/2)' })).status).toBe(204);
    expect((await listed()).progress).toBeCloseTo(0.375, 5);

    expect((await api.put(`/api/books/${id}/position`, { cfi: 'epubcfi(/6/8!/4/2)', progress: 1 })).status).toBe(
      204,
    );
    expect((await listed()).progress).toBe(1);
  });

  test('rejects progress outside 0 to 1, or not a number', async () => {
    const api = await signedIn(OWNER);
    const id = await newBook(api, 'Bad Progress');
    for (const progress of [-0.1, 1.5, '0.5', null]) {
      expect((await api.put(`/api/books/${id}/position`, { page: 1, progress })).status).toBe(400);
    }
    const { books } = (await (await api.get('/api/books')).json()) as { books: ListItem[] };
    expect(books.find((b) => b.id === id)!.progress).toBeNull();
  });

  test('the chapter saved with a position is listed with the book; leaving it out keeps it, null clears it', async () => {
    const api = await signedIn(OWNER);
    const id = await newBook(api, 'Chapter Book');
    const chapter = async () =>
      ((await (await api.get('/api/books')).json()) as { books: ListItem[] }).books.find((b) => b.id === id)!
        .chapter;
    expect(await chapter()).toBeNull();

    expect((await api.put(`/api/books/${id}/position`, { page: 3, chapter: 'Chapter 2' })).status).toBe(204);
    expect(await chapter()).toBe('Chapter 2');
    // The chapter is not part of the location.
    expect(await (await api.get(`/api/books/${id}/position`)).json()).toEqual({ location: { page: 3 } });

    // A save sent before the book's contents were read leaves the chapter out, and keeps the last one.
    expect((await api.put(`/api/books/${id}/position`, { page: 4, progress: 0.5 })).status).toBe(204);
    expect(await chapter()).toBe('Chapter 2');

    expect((await api.put(`/api/books/${id}/position`, { page: 5, chapter: 'Chapter 3' })).status).toBe(204);
    expect(await chapter()).toBe('Chapter 3');

    // Null says no contents entry covers this place.
    expect((await api.put(`/api/books/${id}/position`, { page: 1, chapter: null })).status).toBe(204);
    expect(await chapter()).toBeNull();
  });

  test('a chapter label is trimmed, and a very long one is cut to 200 characters rather than refused', async () => {
    const api = await signedIn(OWNER);
    const id = await newBook(api, 'Long Chapter Book');
    const chapter = async () =>
      ((await (await api.get('/api/books')).json()) as { books: ListItem[] }).books.find((b) => b.id === id)!
        .chapter;

    expect((await api.put(`/api/books/${id}/position`, { page: 1, chapter: '  Chapter 1  ' })).status).toBe(204);
    expect(await chapter()).toBe('Chapter 1');

    expect((await api.put(`/api/books/${id}/position`, { page: 2, chapter: 'é'.repeat(300) })).status).toBe(204);
    expect(await chapter()).toBe('é'.repeat(200));
  });

  test('rejects a chapter that is not a non-empty string, or null', async () => {
    const api = await signedIn(OWNER);
    const id = await newBook(api, 'Bad Chapter');
    expect((await api.put(`/api/books/${id}/position`, { page: 1, chapter: 'Kept' })).status).toBe(204);
    for (const chapter of [7, '', '   ', true, ['Chapter 1'], {}]) {
      expect((await api.put(`/api/books/${id}/position`, { page: 2, chapter })).status).toBe(400);
    }
    const { books } = (await (await api.get('/api/books')).json()) as { books: ListItem[] };
    expect(books.find((b) => b.id === id)!.chapter).toBe('Kept');
    expect(await (await api.get(`/api/books/${id}/position`)).json()).toEqual({ location: { page: 1 } });
  });
});

describe('reading history', () => {
  type Event = { location: unknown; progress: number | null; chapter_label: string | null };

  /** A Supabase client signed in as the user, so row-level security applies to it as to the app. */
  async function clientFor(user: { email: string; password: string }) {
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { auth: { persistSession: false } },
    );
    const { error } = await supabase.auth.signInWithPassword(user);
    expect(error).toBeNull();
    return supabase;
  }

  async function eventsOf(user: { email: string; password: string }, bookId: string): Promise<Event[]> {
    const { data, error } = await (await clientFor(user))
      .from('reading_events')
      .select('location, progress, chapter_label')
      .eq('book_id', bookId)
      .order('id');
    expect(error).toBeNull();
    return data!;
  }

  test('every saved position is kept, in order, and only its owner sees it', async () => {
    const api = await signedIn(OWNER);
    const id = await newBook(api, 'History Book');
    expect(await eventsOf(OWNER, id)).toEqual([]);

    await api.put(`/api/books/${id}/position`, { page: 1, progress: 0.25, chapter: 'One' });
    await api.put(`/api/books/${id}/position`, { page: 2, progress: 0.5 });
    // A refused position is not reading.
    await api.put(`/api/books/${id}/position`, { page: 0 });

    expect(await eventsOf(OWNER, id)).toEqual([
      { location: { page: 1 }, progress: 0.25, chapter_label: 'One' },
      { location: { page: 2 }, progress: 0.5, chapter_label: null },
    ]);
    expect(await eventsOf(INTRUDER, id)).toEqual([]);
  });

  test('an event cannot be changed or deleted, or added in the name of someone else', async () => {
    const api = await signedIn(OWNER);
    const id = await newBook(api, 'Append Only');
    await api.put(`/api/books/${id}/position`, { page: 1 });

    const owner = await clientFor(OWNER);
    const denied = '42501'; // insufficient_privilege
    const updated = await owner.from('reading_events').update({ progress: 1 }).eq('book_id', id);
    expect(updated.error?.code).toBe(denied);
    const deleted = await owner.from('reading_events').delete().eq('book_id', id);
    expect(deleted.error?.code).toBe(denied);
    const forged = await owner
      .from('reading_events')
      .insert({ book_id: id, location: { page: 9 }, owner_id: await userId(INTRUDER.email) });
    expect(forged.error?.code).toBe(denied);

    expect(await eventsOf(OWNER, id)).toEqual([
      { location: { page: 1 }, progress: null, chapter_label: null },
    ]);
  });

  test('deleting a book keeps its history', async () => {
    const api = await signedIn(OWNER);
    const id = await newBook(api, 'Deleted Later');
    const chapter = `Kept ${id}`;
    await api.put(`/api/books/${id}/position`, { page: 7, chapter });
    expect((await api.del(`/api/books/${id}`)).ok).toBe(true);

    const { data, error } = await (await clientFor(OWNER))
      .from('reading_events')
      .select('book_id, location')
      .eq('chapter_label', chapter);
    expect(error).toBeNull();
    expect(data).toEqual([{ book_id: null, location: { page: 7 } }]);
  });
});
