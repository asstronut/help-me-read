import type { Rect } from '@/lib/types';

/**
 * Where a highlight ends on the page: the right end and the top of its last line. Its rects come
 * in the text layer's order, which in a PDF need not be the order on the page (a justified line is
 * often several pieces, written in any order), so the last line is found by position: the lowest
 * rect, and every rect level with it.
 */
export function highlightEnd(rects: Rect[]): { x: number; y: number } | null {
  if (rects.length === 0) return null;
  const middle = (r: Rect) => r.y + r.h / 2;
  const lowest = rects.reduce((a, b) => (middle(b) > middle(a) ? b : a));
  const line = rects.filter((r) => Math.abs(middle(r) - middle(lowest)) < lowest.h / 2);
  return {
    x: Math.max(...line.map((r) => r.x + r.w)),
    y: Math.min(...line.map((r) => r.y)),
  };
}
