import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { BASE_URL } from '../helpers/api-client';
import { oauthAccessToken } from '../helpers/oauth';
import { PDF_ANCHOR, PDF_SEGMENTS, newBook, signedInOwner } from '../helpers/threads';
import { INTRUDER, OWNER, adminClient, ensureUser, userId } from '../helpers/users';

const MCP_URL = `${BASE_URL}/api/mcp`;
const METADATA_URL = `${MCP_URL}/oauth-protected-resource`;
const NO_SUCH_ID = '00000000-0000-4000-8000-000000000000';

type BookRef = { id: string; title: string } | null;
type Vocab = { term: string; meaning: string | null; sentence: string; book: BookRef; savedAt: string };
type Highlight = {
  kind: string;
  quote: string;
  note: string | null;
  color: string;
  book: BookRef;
  place: string | null;
  createdAt: string;
  thread: { id: string; action: string } | null;
};
type List<T> = { total: number; nextOffset: number | null; items: T[] };

const admin = adminClient();
let ownerId: string;
let token: Awaited<ReturnType<typeof oauthAccessToken>>;
let client: Client;
/** Has the vocab, highlights and threads the tests below name. */
let bookId: string;
let secondBookId: string;
/** Has 1,050 Vocab entries, more than the Data API returns at once. */
let bigBookId: string;
let deletedBookId: string;
let steepThreadId: string;
let askThreadId: string;

/** Adds rows as the owner's, and returns their ids in the same order. */
async function insert(table: string, rows: Record<string, unknown>[]): Promise<string[]> {
  const { data, error } = await admin
    .from(table)
    .insert(rows.map((r) => ({ owner_id: ownerId, ...r })))
    .select('id');
  expect(error).toBeNull();
  return data!.map((r) => r.id as string);
}

const highlight = (row: Record<string, unknown>) => ({
  book_id: bookId,
  kind: 'note',
  color: 'yellow',
  segment_seq: 0,
  anchor: PDF_ANCHOR,
  note: null,
  ...row,
});

async function call(name: string, args: Record<string, unknown> = {}) {
  const result = await client.callTool({ name, arguments: args });
  const [content] = result.content as { type: string; text: string }[];
  return { isError: result.isError === true, text: content.text };
}

async function read<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  const { isError, text } = await call(name, args);
  expect(isError, text).toBe(false);
  return JSON.parse(text) as T;
}

const vocab = (args: Record<string, unknown>) => read<List<Vocab>>('list_vocab', args);
const highlights = (args: Record<string, unknown>) => read<List<Highlight>>('list_highlights', args);
const terms = (list: List<Vocab>) => list.items.map((v) => v.term);
const quotes = (list: List<Highlight>) => list.items.map((h) => h.quote);

beforeAll(async () => {
  await ensureUser(OWNER.email, OWNER.password);
  await ensureUser(INTRUDER.email, INTRUDER.password);
  ownerId = await userId(OWNER.email);
  const api = await signedInOwner();
  bookId = await newBook(api, 'pdf', PDF_SEGMENTS);
  secondBookId = await newBook(api, 'epub', null);
  bigBookId = await newBook(api, 'pdf', null);
  deletedBookId = await newBook(api, 'pdf', null);

  const entry = (row: Record<string, unknown>) => ({ book_id: bookId, sentence: '', meaning: '', ...row });
  await insert('vocab_entries', [
    entry({ term: 'steep', sentence: 'The bank was steep.', meaning: 'Rising sharply', created_at: '2024-03-01T00:30:00+07:00' }),
    entry({ term: '100% "sure" (a.k.a. *certain*)', meaning: 'No doubt', created_at: '2024-03-10T00:00:00Z' }),
    entry({ term: 'ephemeral', created_at: '2024-04-01T00:00:00Z' }),
    entry({ term: 'orphaned-term', book_id: deletedBookId, created_at: '2024-01-01T00:00:00Z' }),
  ]);
  await insert(
    'vocab_entries',
    Array.from({ length: 1050 }, (_, i) =>
      entry({ term: `w${i}`, book_id: bigBookId, created_at: '2023-01-01T00:00:00Z' }),
    ),
  );
  expect((await admin.from('books').delete().eq('id', deletedBookId)).error).toBeNull();

  const [, steep, ask] = await insert('highlights', [
    highlight({ quote: 'pale light', note: 'Lovely', color: 'green', segment_seq: 1, created_at: '2024-03-01T00:00:00Z' }),
    highlight({ quote: 'steep', kind: 'thread', created_at: '2024-03-02T00:00:00Z' }),
    highlight({ quote: 'Final page.', kind: 'thread', segment_seq: 2, created_at: '2024-03-03T00:00:00Z' }),
    highlight({ quote: 'elsewhere', book_id: secondBookId, created_at: '2024-03-04T00:00:00Z' }),
  ]);
  [steepThreadId, askThreadId] = await insert('threads', [
    { highlight_id: steep, action: 'define', context_scope: 'page', translation_language: 'Indonesian', answer_language: 'English' },
    { highlight_id: ask, action: 'ask', context_scope: 'book', translation_language: 'Indonesian', answer_language: 'English' },
  ]);
  const at = (second: number) => `2024-03-05T00:00:0${second}Z`;
  await insert('messages', [
    { thread_id: steepThreadId, role: 'assistant', content: 'Half an ans', status: 'failed', created_at: at(0) },
    { thread_id: steepThreadId, role: 'assistant', content: 'Rising sharply.', status: 'complete', created_at: at(1) },
    { thread_id: steepThreadId, role: 'user', content: 'More?', status: 'complete', created_at: at(2) },
    { thread_id: steepThreadId, role: 'assistant', content: 'Like a cliff.', status: 'complete', created_at: at(3) },
    { thread_id: steepThreadId, role: 'assistant', content: 'Like a wall.', status: 'complete', created_at: at(4) },
    { thread_id: askThreadId, role: 'user', content: 'Who wrote this?', status: 'complete', created_at: at(5) },
    { thread_id: askThreadId, role: 'assistant', content: 'It was', status: 'failed', created_at: at(6) },
  ]);

  token = await oauthAccessToken(OWNER);
  client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(MCP_URL), {
      requestInit: { headers: { Authorization: `Bearer ${token.accessToken}` } },
    }),
  );
});

afterAll(async () => {
  await client?.close();
  await token?.remove();
  const books = [bookId, secondBookId, bigBookId];
  await admin.from('vocab_entries').delete().in('book_id', books);
  await admin.from('vocab_entries').delete().eq('owner_id', ownerId).eq('term', 'orphaned-term');
  await admin.from('books').delete().in('id', books);
});

describe('signing in to the MCP server', () => {
  const post = (authorization?: string) =>
    fetch(MCP_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...(authorization && { authorization }),
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });

  test.each(['POST', 'GET', 'DELETE'])('%s without a token gives 401 and says where to sign in', async (method) => {
    const res = await fetch(MCP_URL, { method });
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toBe(`Bearer resource_metadata="${METADATA_URL}"`);
  });

  test.each([
    ['a made-up token', () => 'Bearer not-a-token'],
    ['a token with a changed signature', () => `Bearer ${token.accessToken.slice(0, -8)}AAAAAAAA`],
    ['the public key', () => `Bearer ${process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY}`],
  ])('%s gives 401', async (_, authorization) => {
    const res = await post(authorization());
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toBe(
      `Bearer error="invalid_token", resource_metadata="${METADATA_URL}"`,
    );
  });

  test('a scheme other than Bearer gives 401', async () => {
    expect((await post(`Basic ${token.accessToken}`)).status).toBe(401);
  });

  test('another email gives 403', async () => {
    const intruder = await oauthAccessToken(INTRUDER);
    try {
      expect((await post(`Bearer ${intruder.accessToken}`)).status).toBe(403);
    } finally {
      await intruder.remove();
    }
  });

  test('a token stops working as soon as the reader takes the permission back', async () => {
    const revoked = await oauthAccessToken(OWNER);
    try {
      expect((await post(`Bearer ${revoked.accessToken}`)).status).toBe(200);
      await revoked.revoke();
      expect((await post(`Bearer ${revoked.accessToken}`)).status).toBe(401);
    } finally {
      await revoked.remove();
    }
  });

  test('a deleted client gets no new tokens, so its access ends when the last one expires', async () => {
    const kept = await oauthAccessToken(OWNER);
    expect((await kept.refresh()).status).toBe(200);
    await kept.remove();

    const deleted = await oauthAccessToken(OWNER);
    await deleted.remove();
    expect((await deleted.refresh()).status).toBe(400);
  });

  test('the metadata is public, and leads to a server that describes how to sign in', async () => {
    const res = await fetch(METADATA_URL, { redirect: 'manual' });
    expect(res.status).toBe(200);
    const issuer = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1`;
    expect(await res.json()).toMatchObject({ resource: MCP_URL, authorization_servers: [issuer] });

    const server = await (await fetch(`${issuer}/.well-known/openid-configuration`)).json();
    expect(server).toMatchObject({ issuer, authorization_endpoint: `${issuer}/oauth/authorize` });
  });
});

describe('the MCP tools', () => {
  test('are four, all marked read-only', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['get_threads', 'list_books', 'list_highlights', 'list_vocab']);
    for (const t of tools) expect(t.annotations?.readOnlyHint).toBe(true);
  });

  test('list_books counts highlights and vocab', async () => {
    const { total, items } = await read<{ total: number; items: Record<string, unknown>[] }>('list_books');
    expect(total).toBe(items.length);
    const byId = new Map(items.map((b) => [b.id, b]));
    expect(byId.get(bookId)).toEqual({
      id: bookId,
      title: 'Sample Book',
      author: 'Test Author',
      highlightCount: 3,
      vocabCount: 3,
    });
    expect(byId.get(bigBookId)).toMatchObject({ highlightCount: 0, vocabCount: 1050 });
  });

  test('an unknown argument or a bad value is refused', async () => {
    for (const args of [{ limit: 201 }, { limit: 0 }, { since: '2024-03-01' }, { book_id: 'x' }, { bookId }]) {
      expect((await call('list_vocab', args)).isError, JSON.stringify(args)).toBe(true);
    }
    for (const thread_ids of [[], Array(11).fill(NO_SUCH_ID)]) {
      expect((await call('get_threads', { thread_ids })).isError).toBe(true);
    }
  });

  test.each(['list_vocab', 'list_highlights'])('%s says when there is no such book', async (name) => {
    const { isError, text } = await call(name, { book_id: NO_SUCH_ID });
    expect(isError).toBe(true);
    expect(text).toContain('no book with that id');
  });
});

describe('list_vocab', () => {
  test('gives the entries newest first, or oldest first', async () => {
    const newest = await vocab({ book_id: bookId });
    expect(newest).toMatchObject({ total: 3, nextOffset: null });
    expect(terms(newest)).toEqual(['ephemeral', '100% "sure" (a.k.a. *certain*)', 'steep']);
    expect(newest.items[0].meaning).toBeNull();
    expect(newest.items[2]).toEqual({
      term: 'steep',
      meaning: 'Rising sharply',
      sentence: 'The bank was steep.',
      book: { id: bookId, title: 'Sample Book' },
      savedAt: expect.any(String),
    });
    expect(terms(await vocab({ book_id: bookId, order: 'oldest' }))).toEqual(terms(newest).reverse());
  });

  test("filters by date in the reader's own time zone, from since up to but not including until", async () => {
    // "steep" was saved on 1 March in Jakarta, when it was still 29 February in UTC.
    const march = { book_id: bookId, since: '2024-03-01T00:00:00+07:00', until: '2024-04-01T00:00:00Z' };
    expect(terms(await vocab({ ...march, order: 'oldest' }))).toEqual(['steep', '100% "sure" (a.k.a. *certain*)']);
    expect(terms(await vocab({ ...march, since: '2024-03-01T00:00:00Z' }))).not.toContain('steep');
    expect(terms(await vocab({ book_id: bookId, since: '2024-04-01T00:00:00Z' }))).toEqual(['ephemeral']);
  });

  test('searches the term and the meaning, ignoring case and taking symbols literally', async () => {
    const search = async (query: string) => terms(await vocab({ book_id: bookId, query }));
    expect(await search('STEEP')).toEqual(['steep']);
    expect(await search('rising SH')).toEqual(['steep']);
    const symbols = ['100% "sure" (a.k.a. *certain*)'];
    for (const query of ['100%', '"sure"', '(a.k.a.', '*certain*']) expect(await search(query)).toEqual(symbols);
    for (const query of ['s%p', 's.eep', 's*p', 'st_ep', 'a,b', '\\']) expect(await search(query)).toEqual([]);
  });

  test('keeps entries whose book was deleted', async () => {
    const { items } = await vocab({ query: 'orphaned-term' });
    expect(items).toMatchObject([{ term: 'orphaned-term', book: null }]);
  });

  test('gives 50 by default and 200 at most, and pages through more than 1,000', async () => {
    const first = await vocab({ book_id: bigBookId });
    expect(first).toMatchObject({ total: 1050, nextOffset: 50 });
    expect(first.items).toHaveLength(50);

    const seen = new Set<string>();
    let offset: number | null = 0;
    while (offset !== null) {
      const page: List<Vocab> = await vocab({ book_id: bigBookId, limit: 200, offset });
      expect(page.total).toBe(1050);
      terms(page).forEach((t) => seen.add(t));
      offset = page.nextOffset;
    }
    expect(seen.size).toBe(1050);
    expect(await vocab({ book_id: bigBookId, offset: 5000 })).toEqual({ total: 1050, nextOffset: null, items: [] });
  });

  test('random draws from all the entries, without repeats, and differs each time', async () => {
    const draw = () => vocab({ book_id: bigBookId, order: 'random', limit: 200 });
    const [a, b, c] = [await draw(), await draw(), await draw()];
    for (const d of [a, b, c]) {
      expect(d).toMatchObject({ total: 1050, nextOffset: null });
      expect(new Set(terms(d)).size).toBe(200);
    }
    expect(terms(a)).not.toEqual(terms(b));

    // The ids past the first 1,000 rows must be drawn too. The chance that 600 draws miss all 50 is below 1e-17.
    const { data } = await admin.from('vocab_entries').select('term').eq('book_id', bigBookId).order('id').range(1000, 1049);
    const late = new Set(data!.map((r) => r.term as string));
    expect(late.size).toBe(50);
    expect([a, b, c].flatMap(terms).some((t) => late.has(t))).toBe(true);
  });

  test('random respects the filters and refuses an offset', async () => {
    expect(terms(await vocab({ book_id: bookId, order: 'random', query: 'steep' }))).toEqual(['steep']);
    expect((await call('list_vocab', { order: 'random', offset: 10 })).isError).toBe(true);
  });
});

describe('list_highlights', () => {
  test('gives quote, note, colour, book, page and thread, newest first', async () => {
    const list = await highlights({ book_id: bookId });
    expect(list).toMatchObject({ total: 3, nextOffset: null });
    expect(list.items[0]).toMatchObject({
      quote: 'Final page.',
      kind: 'thread',
      place: 'Page 3',
      thread: { id: askThreadId, action: 'ask' },
    });
    expect(list.items[2]).toEqual({
      kind: 'note',
      quote: 'pale light',
      note: 'Lovely',
      color: 'green',
      book: { id: bookId, title: 'Sample Book' },
      place: 'Page 2',
      createdAt: expect.any(String),
      thread: null,
    });
  });

  test('filters by kind and date, and reads across books', async () => {
    expect(quotes(await highlights({ book_id: bookId, kind: 'note' }))).toEqual(['pale light']);
    expect(quotes(await highlights({ book_id: bookId, kind: 'thread' }))).toEqual(['Final page.', 'steep']);
    const days = { since: '2024-03-03T00:00:00Z', until: '2024-03-05T00:00:00Z' };
    const across = await highlights(days);
    expect(quotes(across)).toEqual(['elsewhere', 'Final page.']);
    // Its book's text is not prepared yet.
    expect(across.items[0].place).toBeNull();
    expect(quotes(await highlights({ ...days, until: '2024-03-04T00:00:00Z' }))).toEqual(['Final page.']);
  });

  test('pages with limit and offset', async () => {
    const first = await highlights({ book_id: bookId, limit: 2 });
    expect(first).toMatchObject({ total: 3, nextOffset: 2 });
    const rest = await highlights({ book_id: bookId, limit: 2, offset: 2 });
    expect(rest).toMatchObject({ total: 3, nextOffset: null });
    expect(quotes(rest)).toEqual(['pale light']);
  });
});

describe('get_threads', () => {
  test('gives every question and complete answer, in the order asked for, and names unknown ids', async () => {
    const result = await read<{ threads: Record<string, unknown>[]; notFound: string[] }>('get_threads', {
      thread_ids: [askThreadId, NO_SUCH_ID, steepThreadId, askThreadId],
    });
    expect(result.notFound).toEqual([NO_SUCH_ID]);
    expect(result.threads).toMatchObject([
      {
        id: askThreadId,
        action: 'ask',
        quote: 'Final page.',
        place: 'Page 3',
        turns: [{ question: 'Who wrote this?', answers: [] }],
      },
      {
        id: steepThreadId,
        action: 'define',
        quote: 'steep',
        book: { id: bookId, title: 'Sample Book' },
        turns: [
          { question: null, answers: ['Rising sharply.'] },
          { question: 'More?', answers: ['Like a cliff.', 'Like a wall.'] },
        ],
      },
    ]);
    expect(JSON.stringify(result)).not.toMatch(/Half an ans|It was/);
  });
});
