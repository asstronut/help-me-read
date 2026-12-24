import { collapse, compare } from 'foliate-js/epubcfi.js';

const SHOW_TEXT = 4;
const TEXT_NODE = 3;

const hasWords = (node: Node | null): node is Text => Boolean(node?.nodeValue?.trim());

/**
 * The page's text, from its first word to the end of its last, or null when it shows no text (a
 * picture). foliate's own range names a paragraph that fits on the page by its element and one
 * that is cut by a position in its text, so the same word gets different names as the text size
 * changes. Here both ends are always positions in text, which compare the same at any size.
 */
export function textOnPage(shown: Range): Range | null {
  const { startContainer, startOffset, endContainer, endOffset } = shown;
  const doc = startContainer.ownerDocument;
  // foliate falls back to the whole body when it finds nothing on the page.
  if (!doc || startContainer === doc.body) return null;
  const walker = doc.createTreeWalker(doc.body, SHOW_TEXT);

  let first: Node | null = startContainer;
  let from = startOffset;
  if (first.nodeType !== TEXT_NODE || !first.nodeValue?.slice(from).trim()) {
    walker.currentNode = startContainer;
    do first = walker.nextNode();
    while (first && !hasWords(first));
    from = 0;
  }
  if (!first?.nodeValue) return null;
  from += first.nodeValue.slice(from).search(/\S/);

  let last: Node | null = endContainer;
  let to = endOffset;
  if (last.nodeType !== TEXT_NODE) {
    // The page's last element, all of it on the page: its last words.
    const inside = doc.createTreeWalker(endContainer, SHOW_TEXT);
    last = null;
    while (inside.nextNode()) if (hasWords(inside.currentNode)) last = inside.currentNode;
    if (!last) {
      // It has no words (a picture): the last ones before it.
      walker.currentNode = endContainer;
      do last = walker.previousNode();
      while (last && !hasWords(last));
    }
    to = last?.nodeValue?.length ?? 0;
  }
  if (!last) return null;

  const text = doc.createRange();
  text.setStart(first, from);
  // An end before the start pulls the start back to it: the page has no words of its own.
  text.setEnd(last, to);
  return text.collapsed ? null : text;
}

/** Where a page of an EPUB starts, and where it ends (that place is on the next page). */
export type PageEnds = { first: string; end: string };

export const pageEnds = (cfi: string): PageEnds => ({ first: collapse(cfi), end: collapse(cfi, true) });

/** Whether the place is on the page. A two-page spread counts as one page. */
export function isOnPage(cfi: string, { first, end }: PageEnds): boolean {
  const fromStart = compare(first, cfi);
  return fromStart === 0 || (fromStart < 0 && compare(cfi, end) < 0);
}
