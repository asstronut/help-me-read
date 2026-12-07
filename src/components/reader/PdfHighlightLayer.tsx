import type { CSSProperties } from 'react';
import { highlightEnd } from '@/lib/reader/highlight-end';
import type { HighlightView, Rect } from '@/lib/types';
import { NoteIcon, THREAD_ICON_PATH, ThreadIcon } from '@/components/ui/icons';
import { HIGHLIGHT_HEX, NOTE_MARK_INK, THREAD_MARKER, THREAD_UNDERLINE, THREAD_WASH } from './highlight-colors';
import { MARKER_AIR, MARKER_SIZE, markerTarget, threadMarkers, type Box } from './thread-markers';

const pdfRects = (h: HighlightView): Rect[] => (h.anchor.format === 'pdf' ? h.anchor.rects : []);

const percent = (n: number) => `${n * 100}%`;

/**
 * One page's highlights, drawn inside the rendered page: rects are fractions of the page, so the
 * boxes follow it at any zoom. Notes are filled; threads get a faint underline, and the thread open
 * in the panel a wash behind its words. Taps are found by `highlightsAt`, so the boxes never get in
 * the way of selecting text.
 *
 * The tints multiply onto white paper, so the text stays dark. Dark inverts the page to black
 * (unless the reader keeps the PDF's colours), where multiply would leave nothing to see, so
 * there the tints are screened on instead.
 */
export function PdfHighlightLayer({
  highlights,
  hoveredId = null,
  openThreadId,
}: {
  highlights: HighlightView[];
  hoveredId?: string | null;
  openThreadId: string | null;
}) {
  return (
    <>
      <div aria-hidden className="pointer-events-none absolute inset-0 z-[1] mix-blend-multiply [.dark_[data-pdf-colours=invert]_&]:mix-blend-screen">
        {highlights.flatMap((h) =>
          pdfRects(h).map((r, i) => {
            const open = h.threadId !== null && h.threadId === openThreadId;
            const style: CSSProperties = {
              left: percent(r.x),
              top: percent(r.y),
              width: percent(r.w),
              height: percent(r.h),
              ...(h.kind === 'note'
                ? {
                    backgroundColor: HIGHLIGHT_HEX[h.color],
                    // A hovered highlight is a little stronger: it can be clicked.
                    opacity: h.id === hoveredId ? 'calc(var(--highlight-alpha) * 1.35)' : 'var(--highlight-alpha)',
                  }
                : {
                    borderBottom: `1px solid ${THREAD_UNDERLINE}`,
                    backgroundColor: open ? THREAD_WASH : undefined,
                  }),
            };
            return (
              <div
                key={`${h.id}-${i}`}
                data-highlight-id={h.id}
                data-highlight-kind={h.kind}
                data-highlight-color={h.color}
                data-thread-open={open || undefined}
                className="absolute"
                style={style}
              />
            );
          }),
        )}
      </div>
      <NoteMarks highlights={highlights} />
    </>
  );
}

/**
 * The mark on a highlight that has a note: a small dot in the highlight's colour at the end of
 * its last line, sitting in the gap above it so it covers no words. It is drawn outside the
 * blended layer, so it keeps its colour on any page. Not tappable: a tap on the words opens the note.
 */
function NoteMarks({ highlights }: { highlights: HighlightView[] }) {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 z-[2]">
      {highlights.map((h) => {
        const end = highlightEnd(pdfRects(h));
        if (h.kind !== 'note' || !h.note || !end) return null;
        return (
          <span
            key={h.id}
            data-note-mark={h.id}
            style={{ left: percent(end.x), top: percent(end.y), backgroundColor: HIGHLIGHT_HEX[h.color], color: NOTE_MARK_INK }}
            className="absolute flex size-[18px] -translate-x-[7px] -translate-y-[calc(100%-4px)] items-center justify-center rounded-full border-2 border-(--pdf-paper)"
          >
            <NoteIcon size={10} strokeWidth={2.6} />
          </span>
        );
      })}
    </div>
  );
}

/** Where a page's text starts, as a share of its width, and the page's own height / width; read from its text layer. */
export type PageText = { left: number; aspect: number };

/**
 * The Thread markers beside one page's lines, in the margin left of its text: the page's own
 * margin and the room beside the page, as much of it as shows. They are placed in the page's slot
 * (`page` is where the whole page is drawn in it, which a crop moves), outside the crop's clip.
 * A tap on one is handled by the reader, which finds its Threads in `data-thread-marker`.
 */
export function PdfThreadMarkers({
  highlights,
  text,
  page,
  besidePage,
}: {
  highlights: HighlightView[];
  text: PageText;
  page: { left: number; top: number; width: number };
  /** The room between the reading column's left edge and the slot. */
  besidePage: number;
}) {
  const height = page.width * text.aspect;
  const toPx = (r: Rect): Box => ({
    left: page.left + r.x * page.width,
    right: page.left + (r.x + r.w) * page.width,
    top: page.top + r.y * height,
    bottom: page.top + (r.y + r.h) * height,
  });
  const columnLeft = page.left + text.left * page.width;
  const lane = besidePage + columnLeft;
  const threads = highlights.flatMap((h) =>
    h.kind === 'thread' && h.threadId !== null ? [{ id: h.threadId, rects: pdfRects(h).map(toPx) }] : [],
  );
  return threadMarkers(threads, () => columnLeft, lane).map((marker) => {
    const target = markerTarget(marker, lane);
    return (
      <div
        key={marker.threadIds.join()}
        aria-hidden
        data-thread-marker={marker.threadIds.join(' ')}
        data-thread-count={marker.threadIds.length}
        className="absolute flex cursor-pointer items-center justify-end"
        style={{
          left: target.left,
          top: target.top,
          width: target.right - target.left,
          height: target.bottom - target.top,
          paddingRight: MARKER_AIR,
          color: THREAD_MARKER,
        }}
      >
        <MarkerIcon count={marker.threadIds.length} />
      </div>
    );
  });
}

/** A speech bubble; for a line with several Threads, filled, with how many. */
function MarkerIcon({ count }: { count: number }) {
  if (count === 1) return <ThreadIcon size={MARKER_SIZE} strokeWidth={2} />;
  return (
    <svg width={MARKER_SIZE} height={MARKER_SIZE} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={THREAD_ICON_PATH} fill="currentColor" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" />
      <text x="12" y="10.5" textAnchor="middle" dominantBaseline="central" fontSize="13" fontWeight="700" style={{ fill: 'var(--bg)' }}>
        {count}
      </text>
    </svg>
  );
}

/** The highlights under a point given as fractions of the page, most recent first. */
export function highlightsAt(
  highlights: HighlightView[],
  page: number,
  x: number,
  y: number,
): HighlightView[] {
  return highlights
    .filter(
      (h) =>
        h.anchor.format === 'pdf' &&
        h.anchor.page === page &&
        h.anchor.rects.some((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h),
    )
    .reverse();
}
