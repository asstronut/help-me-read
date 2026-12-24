import { requireUser } from '@/lib/auth/require-user';
import { parsePlace } from '@/lib/books/place';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Ctx = { params: Promise<{ bookId: string }> };

const notFound = () => Response.json({ message: 'Book not found' }, { status: 404 });

/** Sets the book's bookmark, or moves it: a book has one at most. */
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

    const place = parsePlace(await req.json().catch(() => null));
    if (!place || place.progress === undefined) {
      return Response.json({ message: 'Invalid bookmark' }, { status: 400 });
    }

    const { error } = await supabase.from('bookmarks').upsert({
      book_id: bookId,
      location: place.location,
      progress: place.progress,
      chapter_label: place.chapter ?? null,
      updated_at: new Date().toISOString(),
    });
    if (error) throw error;
    return new Response(null, { status: 204 });
  } catch (e) {
    if (e instanceof Response) return e;
    throw e;
  }
}

/** Removes the book's bookmark; it is no error when there is none. */
export async function DELETE(_req: Request, { params }: Ctx) {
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

    const { error } = await supabase.from('bookmarks').delete().eq('book_id', bookId);
    if (error) throw error;
    return new Response(null, { status: 204 });
  } catch (e) {
    if (e instanceof Response) return e;
    throw e;
  }
}
