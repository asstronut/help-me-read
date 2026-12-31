import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';

// What the MCP tools read. The caller's token decides which rows there are, through row-level security.

type Db = SupabaseClient<Database>;

/** A request that can't be answered as asked. Its message is shown to Claude. */
export class ToolInputError extends Error {}

/** One part of a list. `nextOffset` is null when nothing follows it. */
export type Page<T> = { total: number; nextOffset: number | null; items: T[] };

type Range = { limit: number; offset: number };
type Filters = { bookId?: string; since?: string; until?: string };

// ---------- paging ----------

type Result<T> = { data: T[] | null; count: number | null; error: { code: string } | null };

const PAST_THE_END = 'PGRST103';
// The Data API returns at most 1,000 rows per request, and does not say so when it cuts a result.
const MAX_ROWS = 1000;
// Ids travel in the address, which has a length limit.
const MAX_IDS = 100;

/** The rows from `offset`, and how many there are in all. `query` must ask for an exact count. */
async function readRange<T>(query: (from: number, to: number) => PromiseLike<Result<T>>, { limit, offset }: Range) {
  let { data, count, error } = await query(offset, offset + limit - 1);
  if (error?.code === PAST_THE_END) {
    ({ count, error } = await query(0, 0));
    data = [];
  }
  if (error) throw error;
  return { rows: data ?? [], total: count ?? 0 };
}

async function readAll<T>(query: (from: number, to: number) => PromiseLike<Result<T>>): Promise<T[]> {
  const all: T[] = [];
  for (;;) {
    const { rows, total } = await readRange(query, { limit: MAX_ROWS, offset: all.length });
    all.push(...rows);
    if (rows.length === 0 || all.length >= total) return all;
  }
}

function toPage<T>(items: T[], total: number, offset: number): Page<T> {
  const end = offset + items.length;
  return { total, nextOffset: items.length > 0 && end < total ? end : null, items };
}

/** An empty list for a Book that isn't there would read as "nothing saved in it". */
async function assertBookExists(supabase: Db, bookId: string) {
  const { data, error } = await supabase.from('books').select('id').eq('id', bookId).maybeSingle();
  if (error) throw error;
  if (!data) throw new ToolInputError('There is no book with that id. Use list_books to find the id.');
}

// ---------- books ----------

export async function listBooks(supabase: Db) {
  const books = await readAll((from, to) =>
    supabase
      .from('books')
      .select('id, title, author, highlights(count), vocab_entries(count)', { count: 'exact' })
      .order('created_at', { ascending: false })
      .order('id')
      .range(from, to),
  );
  return {
    total: books.length,
    items: books.map((b) => ({
      id: b.id,
      title: b.title,
      author: b.author,
      highlightCount: b.highlights[0]?.count ?? 0,
      vocabCount: b.vocab_entries[0]?.count ?? 0,
    })),
  };
}

// ---------- vocab ----------

export type VocabOrder = 'newest' | 'oldest' | 'random';

/** A filter for entries whose term or meaning contains `text`, ignoring case. */
function containsText(text: string): string {
  // A regular expression, because the Data API reads every * in a LIKE pattern as a wildcard.
  const pattern = text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
  const quoted = `"${pattern.replace(/["\\]/g, '\\$&')}"`;
  return `term.imatch.${quoted},meaning.imatch.${quoted}`;
}

function vocabQuery<Columns extends string>(
  supabase: Db,
  columns: Columns,
  { bookId, since, until, query }: Filters & { query?: string },
) {
  let q = supabase.from('vocab_entries').select(columns, { count: 'exact' });
  if (bookId) q = q.eq('book_id', bookId);
  if (since) q = q.gte('created_at', since);
  if (until) q = q.lt('created_at', until);
  if (query) q = q.or(containsText(query));
  return q;
}

const VOCAB_COLUMNS = 'id, term, meaning, sentence, created_at, books(id, title)';

/** `count` of the items, each as likely as any other, in random order. */
function sample<T>(items: T[], count: number): T[] {
  const pool = [...items];
  const size = Math.min(count, pool.length);
  for (let i = 0; i < size; i++) {
    const j = i + Math.floor(Math.random() * (pool.length - i));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, size);
}

async function randomVocabRows(supabase: Db, filters: Filters & { query?: string }, limit: number) {
  // The Data API can't order by random, so draw from the ids and then read the chosen rows.
  const ids = await readAll((from, to) => vocabQuery(supabase, 'id', filters).order('id').range(from, to));
  const chosen = sample(ids, limit).map((r) => r.id);
  const chunks: string[][] = [];
  for (let i = 0; i < chosen.length; i += MAX_IDS) chunks.push(chosen.slice(i, i + MAX_IDS));
  const read = await Promise.all(
    chunks.map(async (chunk) => {
      const { data, error } = await supabase.from('vocab_entries').select(VOCAB_COLUMNS).in('id', chunk);
      if (error) throw error;
      return data;
    }),
  );
  const byId = new Map(read.flat().map((r) => [r.id, r]));
  return { rows: chosen.flatMap((id) => byId.get(id) ?? []), total: ids.length };
}

export async function listVocab(
  supabase: Db,
  { order, limit, offset, ...filters }: Filters & Range & { query?: string; order: VocabOrder },
) {
  if (order === 'random' && offset > 0) {
    throw new ToolInputError('offset does not work with order "random": every call is a new draw.');
  }
  const { rows, total } =
    order === 'random'
      ? await randomVocabRows(supabase, filters, limit)
      : await readRange(
          (from, to) =>
            vocabQuery(supabase, VOCAB_COLUMNS, filters)
              .order('created_at', { ascending: order === 'oldest' })
              .order('id')
              .range(from, to),
          { limit, offset },
        );
  if (total === 0 && filters.bookId) await assertBookExists(supabase, filters.bookId);

  const items = rows.map((r) => ({
    term: r.term,
    // The column holds '' while the meaning is unknown.
    meaning: r.meaning || null,
    sentence: r.sentence,
    // null once the Book is deleted.
    book: r.books,
    savedAt: r.created_at,
  }));
  const page = toPage(items, total, offset);
  return order === 'random' ? { ...page, nextOffset: null } : page;
}

// ---------- highlights ----------

type Place = { book_id: string; segment_seq: number };
const placeKey = (p: Place) => `${p.book_id}/${p.segment_seq}`;

/** Finds the page or chapter label of each place. A Book whose text isn't prepared yet has none. */
async function labelsOf(supabase: Db, places: Place[]): Promise<(place: Place) => string | null> {
  const seqsByBook = new Map<string, Set<number>>();
  for (const p of places) {
    seqsByBook.set(p.book_id, (seqsByBook.get(p.book_id) ?? new Set()).add(p.segment_seq));
  }
  const labels = new Map<string, string>();
  await Promise.all(
    [...seqsByBook].map(async ([bookId, seqs]) => {
      const { data, error } = await supabase
        .from('segments')
        .select('book_id, seq, label')
        .eq('book_id', bookId)
        .in('seq', [...seqs]);
      if (error) throw error;
      for (const s of data) labels.set(placeKey({ book_id: s.book_id, segment_seq: s.seq }), s.label);
    }),
  );
  return (place) => labels.get(placeKey(place)) ?? null;
}

export async function listHighlights(
  supabase: Db,
  { bookId, since, until, kind, ...range }: Filters & Range & { kind?: 'note' | 'thread' },
) {
  const { rows, total } = await readRange((from, to) => {
    let q = supabase
      .from('highlights')
      .select('kind, color, quote, note, book_id, segment_seq, created_at, books(id, title), threads(id, action)', {
        count: 'exact',
      });
    if (bookId) q = q.eq('book_id', bookId);
    if (since) q = q.gte('created_at', since);
    if (until) q = q.lt('created_at', until);
    if (kind) q = q.eq('kind', kind);
    return q.order('created_at', { ascending: false }).order('id').range(from, to);
  }, range);
  if (total === 0 && bookId) await assertBookExists(supabase, bookId);

  const labelOf = await labelsOf(supabase, rows);
  const items = rows.map((r) => ({
    kind: r.kind,
    quote: r.quote,
    note: r.note,
    color: r.color,
    book: r.books,
    place: labelOf(r),
    createdAt: r.created_at,
    thread: r.threads[0] ?? null,
  }));
  return toPage(items, total, range.offset);
}

// ---------- threads ----------

type Turn = { question: string | null; answers: string[] };

/** Each question with the answers to it: more than one after a re-ask, none if it was never answered. */
function toTurns(messages: { role: string; status: string; content: string }[]): Turn[] {
  const turns: Turn[] = [];
  for (const m of messages) {
    if (m.role === 'user') {
      turns.push({ question: m.content, answers: [] });
      continue;
    }
    // Only Ask starts with a question; for the other Actions the first answer is to the quote itself.
    if (turns.length === 0) turns.push({ question: null, answers: [] });
    if (m.status === 'complete') turns[turns.length - 1].answers.push(m.content);
  }
  return turns;
}

export async function getThreads(supabase: Db, threadIds: string[]) {
  const ids = [...new Set(threadIds.map((id) => id.toLowerCase()))];
  const [{ data: threads, error }, messages] = await Promise.all([
    supabase
      .from('threads')
      .select('id, action, created_at, highlights(quote, note, book_id, segment_seq, books(id, title))')
      .in('id', ids),
    readAll((from, to) =>
      supabase
        .from('messages')
        .select('thread_id, role, status, content', { count: 'exact' })
        .in('thread_id', ids)
        .order('created_at')
        .order('id')
        .range(from, to),
    ),
  ]);
  if (error) throw error;

  const labelOf = await labelsOf(supabase, threads.map((t) => t.highlights));
  const byId = new Map(threads.map((t) => [t.id, t]));
  return {
    threads: ids.flatMap((id) => {
      const t = byId.get(id);
      if (!t) return [];
      return {
        id,
        action: t.action,
        quote: t.highlights.quote,
        note: t.highlights.note,
        book: t.highlights.books,
        place: labelOf(t.highlights),
        createdAt: t.created_at,
        turns: toTurns(messages.filter((m) => m.thread_id === id)),
      };
    }),
    notFound: ids.filter((id) => !byId.has(id)),
  };
}
