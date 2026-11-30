import type { CSSProperties } from 'react';
import { highlightEnd } from '@/lib/reader/highlight-end';
import type { HighlightView, Rect } from '@/lib/types';
import { NoteIcon } from '@/components/ui/icons';
import { HIGHLIGHT_HEX, HIGHLIGHT_INKS, NOTE_MARK_INK } from './highlight-colors';

const pdfRects = (h: HighlightView): Rect[] => (h.anchor.format === 'pdf' ? h.anchor.rects : []);

const percent = (n: number) => `${n * 100}%`;

/**
 * One page's highlights, drawn inside the rendered page: rects are fractions of the page, so the
 * boxes follow it at any zoom. Notes are filled; threads get a dotted underline. Taps are found by
 * `highlightsAt`, so the boxes never get in the way of selecting text.
 *
 * The tints multiply onto white paper, so the text stays dark. Dark inverts the page to black
 * (unless the reader keeps the PDF's colours), where multiply would leave nothing to see, so
 * there the tints are screened on instead.
 */
export function PdfHighlightLayer({ highlights, hoveredId = null }: { highlights: HighlightView[]; hoveredId?: string | null }) {
  return (
    <>
      <div aria-hidden className="pointer-events-none absolute inset-0 z-[1] mix-blend-multiply [.dark_[data-pdf-colours=invert]_&]:mix-blend-screen">
        {highlights.flatMap((h) =>
          pdfRects(h).map((r, i) => {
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
                : { borderBottom: `2px dotted ${HIGHLIGHT_INKS[h.color]}` }),
            };
            return (
              <div
                key={`${h.id}-${i}`}
                data-highlight-id={h.id}
                data-highlight-kind={h.kind}
                data-highlight-color={h.color}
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
