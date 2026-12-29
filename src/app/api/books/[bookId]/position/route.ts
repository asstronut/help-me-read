import { requireUser } from '@/lib/auth/require-user';
import { parsePlace } from '@/lib/books/place';
import type { ReadingLocation } from '@/lib/types';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Ctx = { params: Promise<{ bookId: string }> };

const notFound = () => Response.json({ message: 'Book not found' }, { status: 404 });

export async function GET(_req: Request, { params }: Ctx) {
  try {
    const { supabase } = await requireUser();
    const { bookId } = await params;
    if (!UUID.test(bookId)) return notFound();

    const { data: book, error: bookError } = await supabase
      .from('books')
      .select('id')
      .eq('id', bookId)
      .maybeSingle();
    if (bookError) throw bookError;
    if (!book) return notFound();

    const { data: row, error } = await supabase
      .from('reading_positions')
      .select('location')
      .eq('book_id', bookId)
      .maybeSingle();
    if (error) throw error;
    return Response.json({ location: (row?.location as ReadingLocation | undefined) ?? null });
  } catch (e) {
    if (e instanceof Response) return e;
    throw e;
  }
}

export async function PUT(req: Request, { params }: Ctx) {
  try {
    const { supabase } = await requireUser();
    const { bookId } = await params;
    if (!UUID.test(bookId)) return notFound();

    const { data: book, error: bookError } = await supabase
      .from('books')
      .select('id')
      .eq('id', bookId)
      .maybeSingle();
    if (bookError) throw bookError;
    if (!book) return notFound();

    const parsed = parsePlace(await req.json().catch(() => null));
    if (!parsed) return Response.json({ message: 'Invalid location' }, { status: 400 });

    const now = new Date().toISOString();
    const { error } = await supabase
      .from('reading_positions')
      .upsert({ book_id: bookId, location: parsed.location, updated_at: now });
    if (error) throw error;
    const [{ error: openedError }, { error: eventError }] = await Promise.all([
      supabase
        .from('books')
        // An undefined progress or chapter is left out of the update, so the stored one stays.
        .update({ last_opened_at: now, progress: parsed.progress, chapter_label: parsed.chapter })
        .eq('id', bookId),
      supabase.from('reading_events').insert({
        book_id: bookId,
        location: parsed.location,
        progress: parsed.progress,
        chapter_label: parsed.chapter,
      }),
    ]);
    // The reading history is extra: losing one event must not make the reader report an unsaved place.
    if (eventError) console.error('Recording the reading event failed', eventError);
    if (openedError) throw openedError;
    return new Response(null, { status: 204 });
  } catch (e) {
    if (e instanceof Response) return e;
    throw e;
  }
}
