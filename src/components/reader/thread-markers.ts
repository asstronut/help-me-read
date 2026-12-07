/** A box on screen, in px. Each caller uses one coordinate space for all its boxes. */
export type Box = { left: number; top: number; right: number; bottom: number };

/** The marker beside one line: the line's vertical extent, the left edge of its column, and its Threads, most recent first. */
export type ThreadMarker = { top: number; bottom: number; columnLeft: number; threadIds: string[] };

/** The narrowest margin a marker fits in: its 15px icon and a little air. */
export const MIN_LANE = 20;

type Span = Pick<Box, 'top' | 'bottom'>;

/** Whether two boxes are on the same line: they overlap vertically by more than half the smaller one's height. */
const sameLine = (a: Span, b: Span) =>
  Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > Math.min(a.bottom - a.top, b.bottom - b.top) / 2;

/**
 * One marker per line. `threads` come oldest first; a Thread belongs to the line of its first rect.
 * `columnLeft` gives the left edge of the column an x is in, and `lane` is the margin left of each
 * column. There are no markers when the margin is narrower than MIN_LANE.
 */
export function threadMarkers(
  threads: readonly { id: string; rects: readonly Box[] }[],
  columnLeft: (x: number) => number,
  lane: number,
): ThreadMarker[] {
  if (lane < MIN_LANE) return [];
  const markers: ThreadMarker[] = [];
  for (const { id, rects } of threads) {
    const first = rects[0];
    if (!first) continue;
    const left = columnLeft(first.left);
    const line = markers.find((m) => m.columnLeft === left && sameLine(m, first));
    if (line) line.threadIds.unshift(id);
    else markers.push({ top: first.top, bottom: first.bottom, columnLeft: left, threadIds: [id] });
  }
  return markers;
}
