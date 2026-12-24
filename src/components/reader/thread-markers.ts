/** A box on screen, in px. Each caller uses one coordinate space for all its boxes. */
export type Box = { left: number; top: number; right: number; bottom: number };

/** A text column: its left edge, and the empty margin left of it. */
export type Column = { left: number; lane: number };

/** The marker beside one line: the line's vertical extent, its column, and its Threads, most recent first. */
export type ThreadMarker = { top: number; bottom: number; column: Column; threadIds: string[] };

/** The marker's icon, in px, and the air between it and the text. */
export const MARKER_SIZE = 15;
export const MARKER_AIR = 4;
/** The tallest and widest a marker's tap target gets. */
const TARGET = 44;

/** The narrowest margin a marker fits in: its icon and its air, less half a px, as layout rounds an EPUB's 19px margin to 18.97. */
export const MIN_LANE = MARKER_SIZE + MARKER_AIR - 0.5;

type Span = Pick<Box, 'top' | 'bottom'>;

/** Whether two boxes are on the same line: they overlap vertically by more than half the smaller one's height. */
const sameLine = (a: Span, b: Span) =>
  Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > Math.min(a.bottom - a.top, b.bottom - b.top) / 2;

/**
 * One marker per line. `threads` come oldest first; a Thread belongs to the line of its first rect.
 * `columnOf` gives the column a box is in. A column whose margin is narrower than MIN_LANE gets no markers.
 */
export function threadMarkers(
  threads: readonly { id: string; rects: readonly Box[] }[],
  columnOf: (box: Box) => Column,
): ThreadMarker[] {
  const markers: ThreadMarker[] = [];
  for (const { id, rects } of threads) {
    const first = rects[0];
    if (!first) continue;
    const column = columnOf(first);
    if (column.lane < MIN_LANE) continue;
    const line = markers.find((m) => m.column.left === column.left && sameLine(m, first));
    if (line) line.threadIds.unshift(id);
    else markers.push({ top: first.top, bottom: first.bottom, column, threadIds: [id] });
  }
  return markers;
}

/**
 * A marker's tap target: 44px tall, centred on its line, and as wide as the margin up to 44px,
 * ending at the column's edge so it covers no text. The icon sits at its right, MARKER_AIR from the text.
 */
export function markerTarget({ top, bottom, column }: ThreadMarker): Box {
  const middle = (top + bottom) / 2;
  return {
    left: column.left - Math.min(column.lane, TARGET),
    right: column.left,
    top: middle - TARGET / 2,
    bottom: middle + TARGET / 2,
  };
}
