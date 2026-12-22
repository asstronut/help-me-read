import type { Database } from '@/lib/supabase/database.types';
import type { Bookmark, BookFormat, ReadingLocation } from '@/lib/types';

type Tables = Database['public']['Tables'];
export type BookRow = Tables['books']['Row'];
type BookmarkRow = Pick<Tables['bookmarks']['Row'], 'location' | 'progress' | 'chapter_label'>;

export type BookItem = {
  id: string;
  title: string;
  author: string | null;
  format: BookFormat;
  extracted: boolean;
  lastOpenedAt: string | null;
  /** How far through the book the reader is, 0 to 1; null until it is first read. */
  progress: number | null;
  /** The chapter the reader was in when they last left the book; null when unknown. */
  chapter: string | null;
  /** The reader's own mark, which wins over the auto-saved place above; null when there is none. */
  bookmark: Bookmark | null;
};

export const BOOK_COLUMNS =
  'id, title, author, format, storage_path, segment_count, extracted_at, last_opened_at, progress, chapter_label, bookmarks(location, progress, chapter_label)';

export function toBookItem(
  row: Pick<
    BookRow,
    'id' | 'title' | 'author' | 'format' | 'extracted_at' | 'last_opened_at' | 'progress' | 'chapter_label'
  > & { bookmarks: BookmarkRow | null },
): BookItem {
  return {
    id: row.id,
    title: row.title,
    author: row.author,
    format: row.format as BookFormat,
    extracted: row.extracted_at !== null,
    lastOpenedAt: row.last_opened_at,
    progress: row.progress,
    chapter: row.chapter_label,
    bookmark: row.bookmarks && {
      location: row.bookmarks.location as ReadingLocation,
      progress: row.bookmarks.progress,
      chapter: row.bookmarks.chapter_label,
    },
  };
}
