'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ThreadPanel } from '@/components/thread/ThreadPanel';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { Hint } from '@/components/ui/Hint';
import { Toast } from '@/components/ui/Toast';
import { cn } from '@/components/ui/cn';
import { CheckIcon, NoteIcon } from '@/components/ui/icons';
import type { BookLanguages } from '@/lib/languages';
import { bookmarkAnchor } from '@/lib/reader/bookmark';
import { currentPdfItem, type ContentsItem } from '@/lib/reader/contents';
import type { ScreenBox } from '@/lib/reader/place-card';
import { PREFS, readPref, writePref } from '@/lib/reader/reading-prefs';
import { e2eHooksEnabled } from '@/lib/test-mode';
import type {
  Action,
  Anchor,
  Bookmark,
  BookFormat,
  HighlightColor,
  HighlightView,
  MenuItem,
  ReaderSelection,
  ReadingLocation,
} from '@/lib/types';
import { HighlightsPanel } from './HighlightsPanel';
import { NoteEditor } from './NoteEditor';
import type { ReaderControls } from './reader-controls';
import { LanguageOptions } from './ReadingSettings';
import { BESIDE, TOUCH, useMediaQuery } from './useMediaQuery';
import { SelectionMenu, type SelectionBox } from './SelectionMenu';
import { NOTICE_MS, UNDO_MS } from './toast-times';
import { useBookmark } from './useBookmark';
import { useBookLanguages } from './useBookLanguages';

// pdf.js needs the browser, so the reader is never rendered on the server.
const PdfReader = dynamic(() => import('./PdfReader'), { ssr: false });
const EpubReader = dynamic(() => import('./EpubReader'), { ssr: false });

type Current = { selection: ReaderSelection; box: SelectionBox };

/** The highlight in the note editor, and where it was on screen when it opened. */
type Editing = { highlight: HighlightView; box: ScreenBox | null; focusText: boolean };

declare global {
  interface Window {
    __hmrSelection?: ReaderSelection | null;
  }
}

type Loaded = {
  title: string;
  format: BookFormat;
  /** Signed, and good for an hour only: null from when the reader is hidden until it is signed again. */
  fileUrl: string | null;
  /** The auto-saved place. */
  location: ReadingLocation | null;
  bookmark: Bookmark | null;
};

/**
 * The thread in the panel: an existing one, or a new one on the picked selection until it is saved.
 * Each opening gets its own key. One opened from the highlights list keeps the list behind it, for Back.
 */
type OpenThread = { key: number } & (
  | { threadId: string; fromList: boolean }
  | { threadId: null; action: Action; selection: ReaderSelection }
);

async function load(bookId: string): Promise<Loaded> {
  const [book, position] = await Promise.all([
    fetch(`/api/books/${bookId}`),
    fetch(`/api/books/${bookId}/position`),
  ]);
  if (!book.ok || !position.ok) throw new Error('load failed');
  const { title, format, fileUrl, bookmark } = (await book.json()) as {
    title: string;
    format: BookFormat;
    fileUrl: string;
    bookmark: Bookmark | null;
  };
  const { location } = (await position.json()) as { location: ReadingLocation | null };
  return { title, format, fileUrl, location, bookmark };
}

/** The book's highlights, or null when they cannot be loaded. Never rejects. */
async function loadHighlights(bookId: string): Promise<HighlightView[] | null> {
  try {
    const res = await fetch(`/api/highlights?bookId=${bookId}`);
    if (!res.ok) return null;
    return ((await res.json()) as { highlights: HighlightView[] }).highlights;
  } catch {
    return null;
  }
}

/** Saves a note highlight on the selection; null when it could not be saved. Never rejects. */
async function addNoteHighlight(
  selection: ReaderSelection,
  color: HighlightColor,
): Promise<HighlightView | null> {
  try {
    const res = await fetch('/api/highlights', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ bookId: selection.bookId, selection, color }),
    });
    return res.ok ? ((await res.json()) as HighlightView) : null;
  } catch {
    return null;
  }
}

/** Saves the selection to vocab; false when it could not be saved. Never rejects. */
async function saveToVocab(selection: ReaderSelection): Promise<boolean> {
  try {
    const res = await fetch('/api/vocab', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ bookId: selection.bookId, selection }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Deletes a highlight on the server; false when that failed. Never rejects. */
async function deleteOnServer(highlightId: string): Promise<boolean> {
  try {
    // keepalive: a delete sent as the page goes away still arrives.
    const res = await fetch(`/api/highlights/${highlightId}`, { method: 'DELETE', keepalive: true });
    return res.ok || res.status === 404;
  } catch {
    return false;
  }
}

/** Where a PDF highlight is drawn now: the box around its marks on the page, or null when it is not drawn. */
function drawnBox(highlightId: string): ScreenBox | null {
  const marks = document.querySelectorAll(`[data-highlight-id="${highlightId}"]`);
  if (marks.length === 0) return null;
  const box = { top: Infinity, bottom: -Infinity, left: Infinity, right: -Infinity };
  for (const mark of marks) {
    const r = mark.getBoundingClientRect();
    box.top = Math.min(box.top, r.top);
    box.bottom = Math.max(box.bottom, r.bottom);
    box.left = Math.min(box.left, r.left);
    box.right = Math.max(box.right, r.right);
  }
  return box;
}

/** How long the mouse rests on a highlight before its hint shows. */
const HINT_DELAY_MS = 400;

type Props = {
  bookId: string;
  threadId: string | null;
  /** Opens the book here instead of at the bookmark or the saved position. */
  at: Anchor | null;
  /** The book's languages; null when they could not be read. */
  languages: BookLanguages | null;
};

export function ReadView({ bookId, threadId, at, languages: initialLanguages }: Props) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const [current, setCurrent] = useState<Current | null>(null);
  const [open, setOpen] = useState<OpenThread | null>(threadId ? { key: 0, threadId, fromList: false } : null);
  const [highlights, setHighlights] = useState<HighlightView[]>([]);
  const [editing, setEditing] = useState<Editing | null>(null);
  // A deleted highlight, while Undo can still bring it back; its index puts it back in place.
  const [undo, setUndo] = useState<{ highlight: HighlightView; index: number } | null>(null);
  const undoRef = useRef(undo);
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // The highlights and threads panel. It shares the right side with the thread panel: one at a time.
  const [listOpen, setListOpen] = useState(false);
  const [pdfContents, setPdfContents] = useState<ContentsItem[]>([]);
  const controls = useRef<ReaderControls | null>(null);
  const { languages, choose: chooseLanguage, error: languageError } = useBookLanguages(bookId, initialLanguages);
  const { bookmark, load: loadBookmark, ...marking } = useBookmark(bookId);
  const linked = at !== null;
  const panelsBeside = useMediaQuery(BESIDE);
  const touch = useMediaQuery(TOUCH);
  // "Add a note" on hover teaches the feature; once the reader has saved a note it stops.
  const [hintDone, setHintDone] = useState(() => readPref(PREFS.noteHintDone));
  const [hint, setHint] = useState<{ x: number; y: number } | null>(null);
  const hintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Tapping the same overlapping highlights again moves on to the next one.
  const lastTap = useRef<{ ids: string; index: number } | null>(null);

  const refreshHighlights = useCallback(() => {
    void loadHighlights(bookId).then((list) => {
      if (list) setHighlights(list);
      else setProblem('Could not load highlights.');
    });
  }, [bookId]);

  useEffect(() => {
    let left = false;
    load(bookId).then(
      (book) => {
        if (left) return;
        setFailed(false);
        setLoaded(book);
        loadBookmark(book.bookmark);
        // Back from the Library, where the reader was kept, hidden, on the page it was left on: a
        // PDF goes to its bookmark here. An EPUB is opened anew, from the place given to it below.
        if (book.bookmark && book.format === 'pdf' && !linked) controls.current?.goTo(bookmarkAnchor(book.bookmark));
      },
      () => {
        if (!left) setFailed(true);
      },
    );
    refreshHighlights();
    // The Library hides the reader without unmounting it. Back from there the old link may have expired,
    // so the book waits for the new one.
    return () => {
      left = true;
      setLoaded((book) => book && { ...book, fileUrl: null });
    };
  }, [bookId, refreshHighlights, loadBookmark, linked]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (e2eHooksEnabled()) window.__hmrSelection = current?.selection ?? null;
  }, [current]);

  /** Sends the waiting delete now: Undo's time is up, or the page is going away. */
  const commitDelete = useCallback(() => {
    if (undoTimer.current) clearTimeout(undoTimer.current);
    undoTimer.current = null;
    const pending = undoRef.current;
    undoRef.current = null;
    setUndo(null);
    if (!pending) return;
    void deleteOnServer(pending.highlight.id).then((ok) => {
      if (ok) return;
      setHighlights((prev) => [...prev, pending.highlight]);
      setProblem('Could not delete the highlight.');
    });
  }, []);

  useEffect(() => {
    window.addEventListener('pagehide', commitDelete);
    return () => {
      window.removeEventListener('pagehide', commitDelete);
      commitDelete();
    };
  }, [commitDelete]);

  // An EPUB's editor hangs where the highlight was when it opened; a new layout moves the text away.
  const epub = loaded?.format === 'epub';
  useEffect(() => {
    if (!editing || !epub) return;
    const close = () => setEditing(null);
    window.addEventListener('resize', close);
    return () => window.removeEventListener('resize', close);
  }, [editing, epub]);

  const onSelection = (selection: ReaderSelection | null, box?: SelectionBox) => {
    setCurrent(selection && box ? { selection, box } : null);
    // A new selection (say, a double-click on a highlighted word) takes over from the note editor.
    if (selection) setEditing(null);
  };

  if (failed) {
    return (
      <InlineAlert className="m-4">Could not open this book.</InlineAlert>
    );
  }
  if (!loaded) return <p className="p-4 text-sm text-muted">Loading…</p>;

  const onPick = (item: MenuItem) => {
    setCurrent(null);
    if (!current) return;
    const { selection } = current;
    if (item === 'vocab') {
      setProblem(null);
      void saveToVocab(selection).then((saved) => {
        if (saved) setNotice('Saved to vocab');
        else setProblem('Could not save to vocab.');
      });
      return;
    }
    setListOpen(false);
    setOpen((prev) => ({ key: (prev?.key ?? 0) + 1, threadId: null, action: item, selection }));
  };

  const onColor = (color: HighlightColor) => {
    if (!current) return;
    const { selection } = current;
    setCurrent(null);
    setProblem(null);
    writePref(PREFS.lastHighlightColor, color);
    void addNoteHighlight(selection, color).then((created) => {
      if (created) setHighlights((prev) => [...prev, created]);
      else setProblem('Could not save the highlight.');
    });
  };

  /** Note in the selection menu: a highlight in the last colour used, with its editor open and the cursor in it. */
  const onNote = () => {
    if (!current) return;
    const { selection, box } = current;
    setCurrent(null);
    setProblem(null);
    void addNoteHighlight(selection, readPref(PREFS.lastHighlightColor)).then((created) => {
      if (!created) {
        setProblem('Could not save the highlight.');
        return;
      }
      setHighlights((prev) => [...prev, created]);
      setEditing({ highlight: created, box, focusText: true });
    });
  };

  /** Delete in the note editor: the highlight goes at once, and Undo is offered before the server is told. */
  const onNoteDeleted = (highlight: HighlightView) => {
    commitDelete();
    setEditing(null);
    const pending = { highlight, index: highlights.findIndex((h) => h.id === highlight.id) };
    undoRef.current = pending;
    setUndo(pending);
    setHighlights((prev) => prev.filter((h) => h.id !== highlight.id));
    undoTimer.current = setTimeout(commitDelete, UNDO_MS);
  };

  const undoDelete = () => {
    if (undoTimer.current) clearTimeout(undoTimer.current);
    undoTimer.current = null;
    const pending = undoRef.current;
    undoRef.current = null;
    setUndo(null);
    if (!pending) return;
    const { highlight, index } = pending;
    setHighlights((prev) => [...prev.slice(0, index), highlight, ...prev.slice(index)]);
  };

  const openThread = (id: string, fromList = false) => {
    setListOpen(false);
    setOpen((prev) => ({ key: (prev?.key ?? 0) + 1, threadId: id, fromList }));
  };

  /** Back from a thread opened from the list: the list as it was left. */
  const backToList = () => {
    setOpen(null);
    setListOpen(true);
  };

  /**
   * Goes to a highlight from a panel. On a phone the panel is a sheet over the book that would hide
   * it, so the panel closes, unless closing would lose something (a question being typed).
   */
  const goTo = (anchor: Anchor, closable = true) => {
    controls.current?.goTo(anchor);
    if (panelsBeside || !closable) return;
    setOpen(null);
    setListOpen(false);
  };

  const toggleList = () => {
    setOpen(null);
    setListOpen((o) => !o);
  };

  /** A link to the highlight, for opening it in a new tab: `?at=`, and `?thread=` for a thread. */
  const hrefOf = (highlight: HighlightView) => {
    const params = new URLSearchParams({ at: JSON.stringify(highlight.anchor) });
    if (highlight.threadId) params.set('thread', highlight.threadId);
    return `/read/${bookId}?${params}`;
  };

  /** A PDF's highlights are grouped by its bookmarks when it has them; otherwise by segment label. */
  const chapterOf = (highlight: HighlightView) =>
    highlight.anchor.format === 'pdf' ? (currentPdfItem(pdfContents, highlight.anchor.page)?.label ?? null) : null;

  /** Opens the most recent of the tapped highlights, or the next one when the same ones are tapped again. */
  const onHighlightTap = (tapped: HighlightView[], box?: ScreenBox) => {
    const ids = tapped.map((h) => h.id).join();
    const index = lastTap.current?.ids === ids ? (lastTap.current.index + 1) % tapped.length : 0;
    lastTap.current = { ids, index };
    const highlight = tapped[index];
    if (highlight.threadId) {
      setEditing(null);
      openThread(highlight.threadId);
    } else {
      // On a touch screen the keyboard waits for a tap in the box, so the page stays in view.
      setEditing({ highlight, box: box ?? null, focusText: !touch });
    }
  };

  /** The mouse rests on a note highlight: one without a note gets "Add a note" above it, after a moment. */
  const onHighlightHover = (highlight: HighlightView | null, box?: ScreenBox) => {
    if (hintTimer.current) clearTimeout(hintTimer.current);
    hintTimer.current = null;
    setHint(null);
    const learned = hintDone || highlights.some((h) => h.note);
    if (!highlight || highlight.note || learned || editing || current) return;
    hintTimer.current = setTimeout(() => {
      const where = drawnBox(highlight.id) ?? box;
      if (where) setHint({ x: (where.left + where.right) / 2, y: where.top });
    }, HINT_DELAY_MS);
  };

  /** A new thread was saved: the panel now shows that thread, unless it has since been closed or replaced. */
  const onThreadCreated = (key: number, threadId: string) => {
    refreshHighlights();
    setOpen((prev) => (prev?.key === key ? { key, threadId, fromList: false } : prev));
  };

  const panel = open && (
    <ThreadPanel
      key={open.key}
      onCreated={(threadId) => onThreadCreated(open.key, threadId)}
      onDeleted={(highlightId) => {
        setHighlights((prev) => prev.filter((h) => h.id !== highlightId));
        setOpen(null);
      }}
      {...(open.threadId === null
        ? { threadId: null, action: open.action, selection: open.selection }
        : { threadId: open.threadId })}
      onBack={open.threadId !== null && open.fromList ? backToList : undefined}
      onGoTo={goTo}
      onClose={() => setOpen(null)}
    />
  );
  const sidePanel = Boolean(open) || listOpen;

  const menu = (
    <>
      {current && (
        <SelectionMenu
          selection={current.selection}
          box={current.box}
          language={languages?.effective.translation ?? null}
          onPick={onPick}
          onColor={onColor}
          onNote={onNote}
        />
      )}
      {editing && (
        <NoteEditor
          key={editing.highlight.id}
          highlight={editing.highlight}
          locate={() => drawnBox(editing.highlight.id) ?? (epub ? editing.box : null)}
          focusText={editing.focusText}
          onSaved={(saved) => {
            setHighlights((prev) => prev.map((h) => (h.id === saved.id ? saved : h)));
            setEditing(null);
            if (saved.note) setHintDone(true);
          }}
          onDeleted={onNoteDeleted}
          onClose={() => setEditing(null)}
          onCovered={(pixels) => controls.current?.scrollBy?.(pixels)}
        />
      )}
      {hint && !editing && !current && (
        <Hint at={hint} icon={<NoteIcon size={10} strokeWidth={2} />}>
          Add a note
        </Hint>
      )}
      {(problem || notice || undo || marking.problem || marking.notice) && (
        // Centred over the book (beside the thread panel on desktop), just above the progress
        // footer; on a PDF, above the floating page bar too.
        <div
          className={cn(
            'pointer-events-none fixed inset-x-0 z-50 flex flex-col items-center gap-2 px-4',
            loaded.format === 'pdf' ? 'bottom-[116px] sm:bottom-[144px]' : 'bottom-14 sm:bottom-[76px]',
            sidePanel && 'md:pr-[420px]',
          )}
        >
          {problem && (
            <div className="pointer-events-auto max-w-md rounded-xl bg-surface font-sans shadow-[0_4px_16px_var(--shadow)]">
              <InlineAlert>{problem}</InlineAlert>
            </div>
          )}
          {marking.problem && (
            <div className="pointer-events-auto max-w-md rounded-xl bg-surface font-sans shadow-[0_4px_16px_var(--shadow)]">
              <InlineAlert
                action={marking.problem.retry && { label: 'Try again', onClick: marking.problem.retry }}
              >
                {marking.problem.text}
              </InlineAlert>
            </div>
          )}
          {marking.notice && (
            <Toast
              action={marking.notice.undo && { label: 'Undo', onClick: marking.undo }}
              className="pointer-events-auto font-sans"
            >
              {marking.notice.text}
            </Toast>
          )}
          {notice && (
            <Toast icon={<CheckIcon size={14} />} className="pointer-events-auto font-sans">
              {notice}
            </Toast>
          )}
          {undo && (
            <Toast action={{ label: 'Undo', onClick: undoDelete }} className="pointer-events-auto font-sans">
              Highlight deleted
            </Toast>
          )}
        </div>
      )}
      {panel}
      {(listOpen || (open?.threadId && open.fromList)) && (
        <HighlightsPanel
          hidden={!listOpen}
          highlights={highlights}
          chapterOf={chapterOf}
          hrefOf={hrefOf}
          onOpenThread={(threadId) => openThread(threadId, true)}
          onGoTo={(highlight) => goTo(highlight.anchor)}
          onClose={() => setListOpen(false)}
        />
      )}
    </>
  );
  // On desktop an open side panel (420 px) sits beside the book, so the book reflows into the rest.
  const bookClass = sidePanel ? 'md:pr-[420px]' : undefined;
  const shared = {
    bookId,
    title: loaded.title,
    fileUrl: loaded.fileUrl,
    onSelection,
    highlights,
    openThreadId: open?.threadId ?? null,
    onHighlightTap,
    onHighlightHover,
    bookmark: {
      bookmark,
      onSet: marking.set,
      onRemove: marking.remove,
      onGo: () => {
        if (!bookmark) return;
        controls.current?.goTo(bookmarkAnchor(bookmark));
        marking.say('On your bookmark');
      },
    },
    highlightsOpen: listOpen,
    onHighlights: toggleList,
    languageOptions: languages && (
      <LanguageOptions languages={languages} onChoose={chooseLanguage} error={languageError} />
    ),
    controlsRef: controls,
  };
  // The bookmark the book was loaded with, not the current one: setting it must not reopen the book.
  const opensAt = loaded.bookmark?.location ?? loaded.location;
  if (loaded.format === 'epub') {
    const savedCfi = opensAt && 'cfi' in opensAt ? opensAt.cfi : null;
    const initialCfi = at?.format === 'epub' ? at.cfi : savedCfi;
    return (
      <>
        <div className={bookClass}>
          <EpubReader {...shared} initialCfi={initialCfi} onMove={() => setEditing(null)} />
        </div>
        {menu}
      </>
    );
  }
  const savedPage = opensAt && 'page' in opensAt ? opensAt.page : 1;
  const initialPage = at?.format === 'pdf' ? at.page : savedPage;
  return (
    <>
      <div className={bookClass}>
        <PdfReader {...shared} initialPage={initialPage} onContents={setPdfContents} />
      </div>
      {menu}
    </>
  );
}
