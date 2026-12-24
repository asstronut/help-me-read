/** A box on a PDF page. Both axes are shares of the page's width, so distances compare across them. */
export type PageBox = { left: number; top: number; right: number; bottom: number };

/** A text column: where its text starts, and how much of the page left of it is empty. */
export type TextColumn = { left: number; room: number };

/** How a page's text is laid out: its lines (one per column), and its columns from left to right. */
export type PageLayout = { lines: PageBox[]; columns: TextColumn[] };

/** A column needs this many lines beside another column's, or a few gaps in one line would make one. */
const MIN_LINES = 4;
/** …and lines at least this share of the text's width, or the page numbers of a contents list would be one. */
const MIN_LINE_WIDTH = 0.15;
/** Lines that start within this share of the page's width are in one column: a paragraph's first line is set in. */
const INDENT = 0.05;

const height = (b: PageBox) => b.bottom - b.top;
const shared = (a: PageBox, b: PageBox) => Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
const onOneLine = (a: PageBox, b: PageBox) => shared(a, b) > Math.min(height(a), height(b)) / 2;

/** Joins the pieces of text (words, runs) into lines. A gap as wide as the text is tall ends a line. */
function joinLines(pieces: readonly PageBox[]): PageBox[] {
  const lines: PageBox[] = [];
  for (const piece of [...pieces].sort((a, b) => a.left - b.left)) {
    const line = lines.find(
      (l) => onOneLine(l, piece) && piece.left - l.right < Math.min(height(l), height(piece)),
    );
    if (line) line.right = Math.max(line.right, piece.right);
    else lines.push({ ...piece });
  }
  return lines;
}

/**
 * Reads a page's lines and columns from its pieces of text; null for a page without text. The first
 * column starts where the page's text does. Another one starts where enough lines stand to the right
 * of other lines, and its room is the gap between them.
 */
export function pageLayout(pieces: readonly PageBox[]): PageLayout | null {
  if (pieces.length === 0) return null;
  const lines = joinLines(pieces);
  const left = Math.min(...lines.map((l) => l.left));
  const width = Math.max(...lines.map((l) => l.right)) - left;

  // The lines with a line to their left, and where the nearest one ends.
  const beside = lines
    .flatMap((line) => {
      const ends = lines.filter((other) => other.right <= line.left && shared(other, line) > 0).map((other) => other.right);
      return ends.length > 0 && line.right - line.left >= width * MIN_LINE_WIDTH ? [{ left: line.left, end: Math.max(...ends) }] : [];
    })
    .sort((a, b) => a.left - b.left);

  const columns: TextColumn[] = [{ left, room: left }];
  let group: typeof beside = [];
  beside.forEach((line, i) => {
    group.push(line);
    const next = beside[i + 1];
    if (next && next.left - line.left <= INDENT) return;
    if (group.length >= MIN_LINES) {
      columns.push({ left: group[0].left, room: group[0].left - Math.max(...group.map((l) => l.end)) });
    }
    group = [];
  });
  return { lines, columns };
}

/** The column the text at the start of `box` is in. A line across the whole page is in the first one. */
export function columnAt({ lines, columns }: PageLayout, box: PageBox): TextColumn {
  const middle = (box.left + Math.min(box.right, box.left + height(box))) / 2;
  const line = lines.find((l) => onOneLine(l, box) && l.left <= middle && middle <= l.right);
  const start = line ? line.left : box.left;
  // Half a percent of the page: a line can start a hair left of its column.
  return columns.findLast((c) => c.left <= start + 0.005) ?? columns[0];
}
