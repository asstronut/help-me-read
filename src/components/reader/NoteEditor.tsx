'use client';

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent } from 'react';
import { dropDraft, keepDraft, readDraft } from '@/lib/highlights/drafts';
import { PREFS, writePref } from '@/lib/reader/reading-prefs';
import { placeCard, type ScreenBox } from '@/lib/reader/place-card';
import { HIGHLIGHT_COLORS, type HighlightColor, type HighlightView } from '@/lib/types';
import { Button } from '@/components/ui/Button';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { cn } from '@/components/ui/cn';
import { insetHover } from '@/components/ui/hover';
import { HIGHLIGHT_HEX } from './highlight-colors';
import { SM, useMediaQuery } from './useMediaQuery';

type Props = {
  highlight: HighlightView;
  /** Where the highlight is on screen now; null when it has gone (scrolled away, not drawn). */
  locate: () => ScreenBox | null;
  /** Put the cursor in the box at once. On a touch screen that brings the keyboard up. */
  focusText: boolean;
  onSaved: (highlight: HighlightView) => void;
  /** Delete was pressed. The page removes the highlight and offers Undo. */
  onDeleted: (highlight: HighlightView) => void;
  onClose: () => void;
  /** On a phone: the sheet covers the highlight by this many pixels; scroll the book up that far. */
  onCovered?: (pixels: number) => void;
};

const NAMES: Record<HighlightColor, string> = {
  yellow: 'Yellow',
  green: 'Green',
  blue: 'Blue',
  pink: 'Pink',
};

/** The part of the window not covered by an on-screen keyboard. */
function visibleArea() {
  const vv = window.visualViewport;
  return vv
    ? { width: vv.width, height: vv.height, top: vv.offsetTop }
    : { width: window.innerWidth, height: window.innerHeight, top: 0 };
}

const offScreen = (box: ScreenBox) => box.bottom < 0 || box.top > window.innerHeight;

/**
 * A note highlight's colour and note. On a tablet or desktop it is a card hanging from the
 * highlight (under it, or over it when there is no room), following it as the page scrolls; on a
 * phone a sheet at the bottom, on top of the keyboard. Enter starts a new line; Save, or
 * Ctrl/Cmd+Enter, saves. Leaving any other way (Close, Esc, a press outside, a page turn) keeps
 * unsaved text as a draft in this browser, which the next opening of the highlight brings back.
 */
export function NoteEditor({ highlight, locate, focusText, onSaved, onDeleted, onClose, onCovered }: Props) {
  const sheet = !useMediaQuery(SM);
  const [draft] = useState(() => readDraft(highlight.id));
  const [color, setColor] = useState(highlight.color);
  const [note, setNote] = useState(draft ?? highlight.note ?? '');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [place, setPlace] = useState<{ style: CSSProperties; pointer: CSSProperties; above: boolean } | null>(null);
  const [sheetBottom, setSheetBottom] = useState(0);
  const ref = useRef<HTMLFormElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const live = useRef({ note, finished: false, locate, onClose, onCovered });
  useLayoutEffect(() => {
    live.current = { ...live.current, note, locate, onClose, onCovered };
  });

  // Whatever closes the editor, unsaved text stays behind as a draft (Save and Delete clear it).
  useEffect(() => {
    const id = highlight.id;
    const saved = highlight.note;
    return () => {
      if (!live.current.finished) keepDraft(id, live.current.note, saved);
    };
  }, [highlight.id, highlight.note]);

  // Focus goes back where it was when the editor closes.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const card = ref.current;
    return () => {
      if (card?.contains(document.activeElement) && before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);

  // Beside the highlight on a tablet or desktop; it follows the page and closes once the highlight is gone.
  useLayoutEffect(() => {
    if (sheet) return;
    const card = ref.current;
    if (!card) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const box = live.current.locate();
      if (!box || offScreen(box)) {
        live.current.onClose();
        return;
      }
      const area = visibleArea();
      const p = placeCard(
        { ...box, top: box.top - area.top, bottom: box.bottom - area.top },
        { width: card.offsetWidth, height: card.offsetHeight, viewportWidth: area.width, viewportHeight: area.height },
      );
      const above = p.side === 'above';
      setPlace({
        style: { left: p.left, top: p.top + area.top },
        pointer: { left: p.pointerX, ...(above ? { bottom: -6 } : { top: -6 }) },
        above,
      });
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', schedule, true);
    window.addEventListener('resize', schedule);
    window.visualViewport?.addEventListener('resize', schedule);
    window.visualViewport?.addEventListener('scroll', schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
      window.visualViewport?.removeEventListener('resize', schedule);
      window.visualViewport?.removeEventListener('scroll', schedule);
    };
  }, [sheet]);

  // On a phone the sheet sits on the keyboard, and the book scrolls so the highlight stays above it.
  useLayoutEffect(() => {
    if (!sheet) return;
    const update = () => {
      const area = visibleArea();
      setSheetBottom(Math.max(0, window.innerHeight - area.height - area.top));
    };
    update();
    window.visualViewport?.addEventListener('resize', update);
    return () => window.visualViewport?.removeEventListener('resize', update);
  }, [sheet]);
  useLayoutEffect(() => {
    if (!sheet) return;
    const card = ref.current;
    const box = live.current.locate();
    if (!card || !box) return;
    const covered = box.bottom - (card.getBoundingClientRect().top - 12);
    if (covered > 0) live.current.onCovered?.(covered);
  }, [sheet, sheetBottom]);

  // The cursor goes in the box when asked, once the card is showing (a hidden box cannot take focus).
  const shown = sheet || place !== null;
  const focused = useRef(false);
  useEffect(() => {
    const box = textRef.current;
    if (!shown || focused.current || !focusText || !box) return;
    focused.current = true;
    box.focus({ preventScroll: true });
    box.setSelectionRange(box.value.length, box.value.length);
  }, [shown, focusText]);

  // A press outside the editor closes it, as Esc does.
  useEffect(() => {
    const onPointer = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) live.current.onClose();
    };
    document.addEventListener('pointerdown', onPointer);
    return () => document.removeEventListener('pointerdown', onPointer);
  }, []);

  async function save(e?: FormEvent) {
    e?.preventDefault();
    setBusy(true);
    setProblem(null);
    try {
      const res = await fetch(`/api/highlights/${highlight.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ color, note }),
      });
      if (res.ok) {
        const saved = (await res.json()) as HighlightView;
        live.current.finished = true;
        dropDraft(highlight.id);
        writePref(PREFS.lastHighlightColor, saved.color);
        if (saved.note) writePref(PREFS.noteHintDone, true);
        onSaved(saved);
        return;
      }
    } catch {}
    setProblem('Could not save. Try again.');
    setBusy(false);
  }

  function remove() {
    live.current.finished = true;
    dropDraft(highlight.id);
    onDeleted(highlight);
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !busy) {
      e.preventDefault();
      void save();
    }
  }

  return (
    <form
      ref={ref}
      role="dialog"
      aria-label="Note"
      onSubmit={save}
      onKeyDown={onKeyDown}
      style={sheet ? { bottom: sheetBottom } : (place?.style ?? { visibility: 'hidden' })}
      className={cn(
        'fixed z-50 flex flex-col gap-3 bg-surface font-sans text-sm text-ink',
        sheet
          ? 'motion-rise inset-x-0 rounded-t-2xl border-t border-rule px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-[0_-8px_24px_var(--shadow)]'
          : 'motion-drop w-80 rounded-2xl border border-rule px-4 py-3 shadow-[0_8px_24px_var(--shadow)]',
      )}
    >
      {!sheet && place && (
        <span
          aria-hidden="true"
          style={place.pointer}
          className={cn(
            'absolute -ml-1.5 size-3 rotate-45 border-rule bg-surface',
            place.above ? 'border-r border-b' : 'border-t border-l',
          )}
        />
      )}
      <div className="flex items-center justify-between">
        <span className="text-[11px] tracking-[0.1em] text-muted uppercase">
          {draft !== null ? 'Note · unsaved draft' : 'Note'}
        </span>
        <div role="group" aria-label="Colour" className="-mr-2 flex">
          {HIGHLIGHT_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              aria-label={NAMES[c]}
              aria-pressed={c === color}
              onClick={() => setColor(c)}
              className={cn(
                'group flex size-11 cursor-pointer items-center justify-center rounded-lg',
                insetHover('square'),
                'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent',
              )}
            >
              <span
                aria-hidden="true"
                style={{ backgroundColor: HIGHLIGHT_HEX[c] }}
                className={cn(
                  'size-5 rounded-full',
                  // The chosen colour gets a ring in the ink colour, with a gap of the card's colour.
                  'group-aria-pressed:ring-2 group-aria-pressed:ring-ink group-aria-pressed:ring-offset-2 group-aria-pressed:ring-offset-surface',
                )}
              />
            </button>
          ))}
        </div>
      </div>
      <textarea
        ref={textRef}
        aria-label="Note text"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        rows={3}
        placeholder="Add a note"
        // Grows with the note up to about six lines, then scrolls inside.
        className="max-h-40 min-h-[5.5rem] resize-none rounded-xl border border-rule bg-bg px-3 py-2.5 text-sm leading-normal text-ink [field-sizing:content] placeholder:text-muted focus-visible:outline-2 focus-visible:outline-accent"
      />
      {problem && (
        <InlineAlert action={{ label: 'Try again', onClick: () => void save() }}>{problem}</InlineAlert>
      )}
      <div className="flex items-center justify-between gap-2">
        <Button size="compact" variant="danger" onClick={remove} disabled={busy}>
          Delete
        </Button>
        <div className="flex items-center gap-2">
          <Button size="compact" onClick={onClose}>
            Close
          </Button>
          <Button type="submit" size="compact" variant="primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </div>
    </form>
  );
}
