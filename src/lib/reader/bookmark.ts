import type { Anchor, Bookmark } from '@/lib/types';

/** The bookmark's place in a sentence: "page 87", or an EPUB's chapter; null for an EPUB place in no chapter. */
export const placeName = ({ location, chapter }: Bookmark): string | null =>
  'page' in location ? `page ${location.page}` : chapter;

/** The same, short enough for a menu row or a Library card: "p. 87". */
export const shortPlaceName = ({ location, chapter }: Bookmark): string | null =>
  'page' in location ? `p. ${location.page}` : chapter;

/** The bookmark as a place the reader can go to: the top of a PDF page, or the marked word of an EPUB. */
export const bookmarkAnchor = ({ location }: Bookmark): Anchor =>
  'page' in location
    ? { format: 'pdf', page: location.page, rects: [] }
    : { format: 'epub', cfi: location.cfi };
