import type { BookItem } from '@/lib/books/book-item';
import { shortPlaceName } from '@/lib/reader/bookmark';
import type { Bookmark } from '@/lib/types';

/** How far through the book the Library says the reader is: to the bookmark, or else where they last were. */
export const shownProgress = ({ bookmark, progress }: BookItem): number | null =>
  bookmark ? bookmark.progress : progress;

/** "bookmark p. 87", or "bookmark Chapter 8" for an EPUB. */
export function bookmarkLabel(bookmark: Bookmark): string {
  const place = shortPlaceName(bookmark);
  return place ? `bookmark ${place}` : 'bookmark';
}
