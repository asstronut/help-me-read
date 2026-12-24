'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type {
  DrawAnnotationDetail,
  RelocateDetail,
  SectionLoadDetail,
  ShowAnnotationDetail,
  View,
} from 'foliate-js/view.js';
import { epubContents, findItem, type ContentsItem, type EpubContents } from '@/lib/reader/contents';
import { listenForPageKeys, type PageTurn } from '@/lib/reader/page-keys';
import {
  PREFS,
  usePref,
  type FontSize,
  type LineSpacing,
  type LineWidth,
  type Typeface,
} from '@/lib/reader/reading-prefs';
import { isOnPage, pageEnds, textOnPage, type PageEnds } from '@/lib/reader/text-on-page';
import { captureEpubSelection } from '@/lib/selection/capture-epub';
import { watchPageTaps, watchTaps } from '@/lib/selection/tap';
import { watchSelection } from '@/lib/selection/watch';
import { useShownTheme } from '@/lib/settings/theme-client';
import type { HighlightView, ReaderSelection } from '@/lib/types';
import { THREAD_ICON_PATH } from '@/components/ui/icons';
import type { ReaderControls } from './reader-controls';
import { BookmarkButton, type BookmarkActions } from './BookmarkButton';
import { ContentsOutline, ContentsRail } from './ContentsOutline';
import { HIGHLIGHT_HEX, NOTE_MARK_INK, THREAD_MARKER, THREAD_UNDERLINE, THREAD_WASH } from './highlight-colors';
import { PageTurnEdge } from './PageTurnEdge';
import { ProgressFooter } from './ProgressFooter';
import { ReaderTopBar } from './ReaderTopBar';
import { ReadingSettings, TypographyOptions } from './ReadingSettings';
import type { SelectionBox } from './SelectionMenu';
import { MOUSE, SM, TOUCH, useMediaQuery } from './useMediaQuery';
import { usePositionSaver } from './usePositionSaver';
import {
  MARKER_AIR,
  MARKER_SIZE,
  markerTarget,
  threadMarkers,
  type Box,
  type ThreadMarker,
} from './thread-markers';

type Props = {
  bookId: string;
  title: string;
  fileUrl: string;
  initialCfi: string | null;
  onSelection: (selection: ReaderSelection | null, box?: SelectionBox) => void;
  highlights: HighlightView[];
  /** The thread open in the panel: its words get a wash. */
  openThreadId: string | null;
  /** The highlights under a tap, most recent first, and where their words are on screen. */
  onHighlightTap: (highlights: HighlightView[], box: SelectionBox) => void;
  /** The note highlight under the mouse and where its words are, or null when it leaves (a mouse only). */
  onHighlightHover?: (highlight: HighlightView | null, box?: SelectionBox) => void;
  /** The page moved: a turn, a jump, a new layout. */
  onMove?: () => void;
  bookmark: BookmarkActions;
  highlightsOpen: boolean;
  onHighlights: () => void;
  /** The book's languages, last in Aa. */
  languageOptions: ReactNode;
  /** Filled in by the reader, so the page around it can move it to a highlight. */
  controlsRef: { current: ReaderControls | null };
};

/** foliate puts the text this far below the top of its box (the paginator's `--_margin`). */
const TEXT_TOP = 48;

/** How the chapter's text is set, from the reader's choices in Aa. */
type Look = {
  typeface: Typeface;
  fontSize: FontSize;
  lineSpacing: LineSpacing;
  lineWidth: LineWidth;
  /** On a phone the screen, not the line width, limits the text: the width choice sets the side margins. */
  phone: boolean;
  /** A touch screen: held sideways, it shows two columns side by side, like an open book. */
  spread: boolean;
};

/** Each typeface's CSS variable, set on <html> by next/font in the root layout, and its fallbacks. */
const TYPEFACE_FONTS: Record<Typeface, { variable: string; fallback: string }> = {
  literata: { variable: '--font-literata', fallback: 'Georgia, serif' },
  sans: { variable: '--font-geist-sans', fallback: 'system-ui, sans-serif' },
  hyperlegible: { variable: '--font-atkinson', fallback: 'system-ui, sans-serif' },
};

const LINE_HEIGHTS: Record<LineSpacing, number> = { tight: 1.5, normal: 1.7, airy: 1.9 };

/**
 * The longest line, in ems of the font size (medium is about 70 characters), and on a phone the
 * gap foliate leaves around the text, as a share of the screen's width (foliate's default is 7%).
 */
const LINE_WIDTHS: Record<LineWidth, { em: number; phoneGap: string }> = {
  narrow: { em: 28, phoneGap: '14%' },
  medium: { em: 34, phoneGap: '7%' },
  wide: { em: 42, phoneGap: '3%' },
};
const DESKTOP_GAP = '7%';

/** The family names in a CSS font-family list, without quotes. */
const familyNames = (list: string) => list.split(',').map((f) => f.trim().replace(/^["']|["']$/g, ''));

/**
 * The page's @font-face rules for `families`, with their font URLs made absolute. next/font
 * writes these rules into the page's stylesheets with URLs relative to the stylesheet, and the
 * chapter's iframe sees neither, so the reading font has to be declared again inside it.
 */
function fontFaces(families: string[]): string {
  const rules: string[] = [];
  for (const sheet of document.styleSheets) {
    let list: CSSRuleList;
    try {
      list = sheet.cssRules;
    } catch {
      continue; // a stylesheet from another origin cannot be read
    }
    const base = sheet.href ?? document.baseURI;
    for (const rule of list) {
      if (!(rule instanceof CSSFontFaceRule)) continue;
      const family = familyNames(rule.style.getPropertyValue('font-family'))[0];
      if (!families.includes(family)) continue;
      const absolute = (_: string, quote: string, url: string) => `url(${quote}${new URL(url, base)}${quote})`;
      rules.push(rule.cssText.replace(/url\((["']?)([^"')]+)\1\)/g, absolute));
    }
  }
  return rules.join('\n');
}

let readingFontFaces: string | null = null;

/**
 * The chapter's styles: font size, typeface and line height, and the page's theme colours. The
 * chapter is drawn in an iframe, which inherits none of the page's fonts or CSS variables, so
 * they are copied in here. The typeface is set on each text block rather than inherited from the
 * body, since many books wrap every chapter in a div that names its own font.
 *
 * foliate paints the margin around the chapter with the background it read when the chapter
 * loaded, and repaints it on each `setStyles` from that saved value unless the chapter's html
 * sets `--theme-bg-color`. Setting it makes a theme switch recolour the margin too.
 */
function readerCss(look: Look): string {
  const theme = getComputedStyle(document.documentElement);
  const bg = theme.getPropertyValue('--bg');
  const ink = theme.getPropertyValue('--ink');
  const selection = theme.getPropertyValue('--selection');
  // Each variable holds a list such as `"Literata", "Literata Fallback"`. All three typefaces are
  // declared in the chapter, so a switch needs no new rules; only the chosen one is downloaded.
  const fonts = Object.values(TYPEFACE_FONTS).map((f) => theme.getPropertyValue(f.variable).trim());
  readingFontFaces ??= fontFaces(fonts.filter(Boolean).flatMap(familyNames));
  const { variable, fallback } = TYPEFACE_FONTS[look.typeface];
  const font = theme.getPropertyValue(variable).trim();
  const family = font ? `${font}, ${fallback}` : fallback;
  return `${readingFontFaces}
html, body, p { font-size: ${look.fontSize}px !important; }
html, body { background: ${bg} !important; color: ${ink} !important; }
::selection { background: ${selection} !important; }
html { --theme-bg-color: ${bg}; }
html, body, div, section, article, p, li, blockquote, dd, dt {
  font-family: ${family} !important;
  line-height: ${LINE_HEIGHTS[look.lineSpacing]} !important;
}`;
}

/** Applies the reading styles, and a line width that follows the font size, to the view. */
function styleReader(view: View, look: Look) {
  const width = LINE_WIDTHS[look.lineWidth];
  // foliate-js lays the chapter out in columns no wider than `max-inline-size` (in px only), and
  // puts up to `max-column-count` side by side when they fit, in landscape only (its own container
  // query falls back to one column in portrait). A desktop keeps one column, as designed.
  view.renderer.setAttribute('max-column-count', look.spread ? '2' : '1');
  view.renderer.setAttribute('max-inline-size', `${Math.round(width.em * look.fontSize)}px`);
  view.renderer.setAttribute('gap', look.phone ? width.phoneGap : DESKTOP_GAP);
  view.renderer.setStyles(readerCss(look));
}

/** The range's box in the reader's viewport (the section is drawn in an iframe). */
function boxInViewport(range: Range): SelectionBox {
  const r = range.getBoundingClientRect();
  const frame = range.startContainer.ownerDocument?.defaultView?.frameElement?.getBoundingClientRect();
  const dx = frame?.left ?? 0;
  const dy = frame?.top ?? 0;
  return { top: r.top + dy, bottom: r.bottom + dy, left: r.left + dx, right: r.right + dx };
}

/**
 * The book's EPUB highlights grouped by CFI, the key foliate draws an annotation under: highlights
 * on the same words share one annotation, which draws them all.
 */
function byCfi(highlights: HighlightView[]): Map<string, HighlightView[]> {
  const map = new Map<string, HighlightView[]>();
  for (const h of highlights) {
    if (h.anchor.format !== 'epub') continue;
    const group = map.get(h.anchor.cfi);
    if (group) group.push(h);
    else map.set(h.anchor.cfi, [h]);
  }
  return map;
}

/** What decides how a group is drawn; a change in it draws the group again. */
const looks = (group: HighlightView[], openThreadId: string | null) =>
  group.map((h) => `${h.id}:${h.kind}:${h.color}:${Boolean(h.note)}:${h.threadId === openThreadId}`).join();

const SVG_NS = 'http://www.w3.org/2000/svg';

/** NoteIcon's lines, in its 24px box. */
const NOTE_ICON_PATHS = ['M5 4h14v11l-5 5H5z', 'M14 20v-5h5'];

/**
 * The mark on a highlight that has a note: a dot in its colour at the end of its last line, in
 * the gap above it so it covers no words (as on a PDF page). Drawn at full strength, unlike the tint.
 */
function noteMark(rects: DOMRect[], color: string): SVGElement | null {
  const last = rects[rects.length - 1];
  if (!last) return null;
  const cx = last.right + 2;
  const cy = last.top - 5;
  const g = document.createElementNS(SVG_NS, 'g');
  g.setAttribute('data-note-mark', '');
  const dot = document.createElementNS(SVG_NS, 'circle');
  dot.setAttribute('cx', String(cx));
  dot.setAttribute('cy', String(cy));
  dot.setAttribute('r', '8');
  dot.setAttribute('fill', color);
  // A ring of the page's colour sets the dot off from the line above.
  dot.setAttribute('stroke', getComputedStyle(document.documentElement).getPropertyValue('--bg') || '#fff');
  dot.setAttribute('stroke-width', '2');
  const icon = document.createElementNS(SVG_NS, 'g');
  icon.setAttribute('transform', `translate(${cx - 5} ${cy - 5}) scale(${10 / 24})`);
  icon.setAttribute('fill', 'none');
  icon.setAttribute('stroke', NOTE_MARK_INK);
  icon.setAttribute('stroke-width', '2.6');
  icon.setAttribute('stroke-linecap', 'round');
  icon.setAttribute('stroke-linejoin', 'round');
  for (const d of NOTE_ICON_PATHS) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    icon.append(path);
  }
  g.append(dot, icon);
  return g;
}

/** The open thread's wash: its words' boxes, filled with the accent's tint. */
function wash(rects: readonly Box[]): SVGElement {
  const g = document.createElementNS(SVG_NS, 'g');
  g.setAttribute('data-thread-open', '');
  g.style.fill = THREAD_WASH;
  for (const { left, top, right, bottom } of rects) {
    const rect = document.createElementNS(SVG_NS, 'rect');
    rect.setAttribute('x', String(left));
    rect.setAttribute('y', String(top));
    rect.setAttribute('width', String(right - left));
    rect.setAttribute('height', String(bottom - top));
    g.append(rect);
  }
  return g;
}

/**
 * The chapter's columns, in the overlay's coordinates: the left edge of the column an x is in,
 * and the margin left of each column. foliate pads the chapter by half its column gap and sets
 * the columns a page's width / their number apart, so each column has half the gap free on its left.
 */
function columnsOf(doc: Document): { columnLeft: (x: number) => number; lane: number } {
  const style = (doc.defaultView ?? window).getComputedStyle(doc.documentElement);
  const padding = parseFloat(style.paddingLeft);
  const gap = parseFloat(style.columnGap) || 0;
  const page = parseFloat(style.width);
  const count = Math.max(1, Math.floor((page - 2 * padding + gap) / (parseFloat(style.columnWidth) + gap)));
  const pitch = page / count;
  return { columnLeft: (x) => padding + Math.floor((x - padding + gap / 2) / pitch) * pitch, lane: gap / 2 };
}

/**
 * A Thread marker: a speech bubble beside its line, MARKER_AIR left of the text; for a line with
 * several Threads, filled, with how many. Drawn as the PDF reader's MarkerIcon is.
 */
function markerIcon(marker: ThreadMarker): SVGElement {
  const count = marker.threadIds.length;
  const g = document.createElementNS(SVG_NS, 'g');
  g.setAttribute('data-thread-marker', marker.threadIds.join(' '));
  g.setAttribute('data-thread-count', String(count));
  const x = marker.columnLeft - MARKER_AIR - MARKER_SIZE;
  const y = (marker.top + marker.bottom - MARKER_SIZE) / 2;
  g.setAttribute('transform', `translate(${x} ${y}) scale(${MARKER_SIZE / 24})`);
  const bubble = document.createElementNS(SVG_NS, 'path');
  bubble.setAttribute('d', THREAD_ICON_PATH);
  bubble.setAttribute('stroke-width', '2');
  bubble.setAttribute('stroke-linejoin', 'round');
  bubble.setAttribute('stroke-linecap', 'round');
  // Styles, not attributes: only a style can read the theme's CSS variables.
  bubble.style.stroke = THREAD_MARKER;
  bubble.style.fill = count > 1 ? THREAD_MARKER : 'none';
  g.append(bubble);
  if (count > 1) {
    const label = document.createElementNS(SVG_NS, 'text');
    for (const [name, value] of Object.entries({
      x: '12',
      y: '10.5',
      'text-anchor': 'middle',
      'dominant-baseline': 'central',
      'font-size': '13',
      'font-weight': '700',
    })) {
      label.setAttribute(name, value);
    }
    label.style.fill = 'var(--bg)';
    label.style.fontFamily = 'var(--font-geist-sans), sans-serif';
    label.textContent = String(count);
    g.append(label);
  }
  return g;
}

/**
 * What a tap on the text does, by where it lands across the book: the left third turns back, the
 * right third forward (goLeft and goRight follow the book's direction), the middle shows or hides
 * the reader's controls.
 */
function zoneAction(x: number, book: DOMRect): 'left' | 'right' | 'controls' {
  const third = ((x - book.left) / book.width) * 3;
  if (third < 1) return 'left';
  return third < 2 ? 'controls' : 'right';
}

export default function EpubReader({
  bookId,
  title,
  fileUrl,
  initialCfi,
  onSelection,
  highlights,
  openThreadId,
  onHighlightTap,
  onHighlightHover,
  onMove,
  bookmark,
  highlightsOpen,
  onHighlights,
  languageOptions,
  controlsRef,
}: Props) {
  const [fontSize, setFontSize] = usePref(PREFS.fontSize);
  const [typeface, setTypeface] = usePref(PREFS.typeface);
  const [lineSpacing, setLineSpacing] = usePref(PREFS.lineSpacing);
  const [lineWidth, setLineWidth] = usePref(PREFS.lineWidth);
  const phone = !useMediaQuery(SM);
  const spread = useMediaQuery(TOUCH);
  const look = useMemo<Look>(
    () => ({ typeface, fontSize, lineSpacing, lineWidth, phone, spread }),
    [typeface, fontSize, lineSpacing, lineWidth, phone, spread],
  );
  // The chapter copies the theme's colours in, so it is styled again when the theme changes.
  const theme = useShownTheme();
  const [error, setError] = useState(false);
  const [fraction, setFraction] = useState<number | null>(null);
  // The CFI of the page the reader is on.
  const [cfi, setCfi] = useState<string | null>(null);
  // The first word and the end of that page, for the bookmark.
  const [ends, setEnds] = useState<PageEnds | null>(null);
  const [contents, setContents] = useState<EpubContents | null>(null);
  // foliate's id of the contents entry the page is in.
  const [tocId, setTocId] = useState<number | null>(null);
  // Hidden by a tap in the middle of the text, and shown by the next one. They keep their room
  // while hidden, so the text does not move.
  const [controlsShown, setControlsShown] = useState(true);
  const hideControls = controlsShown ? undefined : 'invisible';
  const { save, status } = usePositionSaver(bookId);
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<View | null>(null);
  const lookRef = useRef(look);
  const onSelectionRef = useRef(onSelection);
  const onHighlightTapRef = useRef(onHighlightTap);
  const onHighlightHoverRef = useRef(onHighlightHover);
  const onMoveRef = useRef(onMove);
  const canHover = useMediaQuery(MOUSE);
  const canHoverRef = useRef(canHover);
  const highlightsRef = useRef(highlights);
  const openThreadIdRef = useRef(openThreadId);
  // What the view has been asked to draw, by CFI, oldest first, and the thread that was open then.
  const drawnRef = useRef(new Map<string, HighlightView[]>());
  const drawnOpenRef = useRef<string | null>(null);
  // Where each thread annotation in the shown section was last drawn, by CFI: its markers go beside it.
  const threadRectsRef = useRef(new Map<string, Box[]>());
  // The markers drawn now, and the margin they were drawn in, for finding the one under a tap.
  const markersRef = useRef<{ markers: ThreadMarker[]; lane: number }>({ markers: [], lane: 0 });
  const markerFrameRef = useRef(0);
  useEffect(() => {
    lookRef.current = look;
    onSelectionRef.current = onSelection;
    onHighlightTapRef.current = onHighlightTap;
    onHighlightHoverRef.current = onHighlightHover;
    onMoveRef.current = onMove;
    canHoverRef.current = canHover;
    highlightsRef.current = highlights;
    openThreadIdRef.current = openThreadId;
  });

  // Stable (refs only), so the key listeners never need replacing.
  const turnPage = useCallback((dir: PageTurn) => {
    void (dir === 1 ? viewRef.current?.next() : viewRef.current?.prev());
  }, []);

  /**
   * Draws the Thread markers of the shown section into its overlay, beside the lines its thread
   * annotations were last drawn on, in place of the ones drawn before.
   */
  const drawMarkers = useCallback(() => {
    markerFrameRef.current = 0;
    const shown = viewRef.current?.renderer.getContents()[0];
    const overlay = shown?.overlayer?.element;
    if (!shown || !overlay) return;
    overlay.querySelector(':scope > [data-thread-markers]')?.remove();
    const { columnLeft, lane } = columnsOf(shown.doc);
    const rects = threadRectsRef.current;
    const threads = highlightsRef.current.flatMap((h) => {
      const drawnAt = h.anchor.format === 'epub' ? rects.get(h.anchor.cfi) : undefined;
      if (h.kind !== 'thread' || h.threadId === null || !drawnAt) return [];
      // A range starting at an element's edge has an empty first box.
      return [{ id: h.threadId, rects: drawnAt.filter((r) => r.right > r.left) }];
    });
    const markers = threadMarkers(threads, columnLeft, lane);
    markersRef.current = { markers, lane };
    const layer = document.createElementNS(SVG_NS, 'g');
    layer.setAttribute('data-thread-markers', '');
    layer.append(...markers.map(markerIcon));
    overlay.append(layer);
  }, []);

  /** Draws the markers again once this frame's annotations are drawn. */
  const scheduleMarkers = useCallback(() => {
    markerFrameRef.current ||= requestAnimationFrame(drawMarkers);
  }, [drawMarkers]);

  /** The marker under a point in the shown section, in its overlay's coordinates. */
  const markerAt = useCallback((x: number, y: number) => {
    const { markers, lane } = markersRef.current;
    return markers.find((m) => {
      const target = markerTarget(m, lane);
      return x >= target.left && x < target.right && y >= target.top && y < target.bottom;
    });
  }, []);

  /** Brings the view's annotations in line with the current highlights and the open thread. */
  const syncAnnotations = useCallback(
    (view: View) => {
      const next = byCfi(highlightsRef.current);
      const drawn = drawnRef.current;
      const open = openThreadIdRef.current;
      const drawnOpen = drawnOpenRef.current;
      drawnRef.current = next;
      drawnOpenRef.current = open;
      for (const value of drawn.keys()) {
        if (next.has(value)) continue;
        view.deleteAnnotation({ value }).catch(() => undefined);
        threadRectsRef.current.delete(value);
      }
      for (const [value, group] of next) {
        const old = drawn.get(value);
        if (!old || looks(old, drawnOpen) !== looks(group, open)) view.addAnnotation({ value }).catch(() => undefined);
      }
      scheduleMarkers();
    },
    [scheduleMarkers],
  );

  useEffect(() => {
    if (viewRef.current) syncAnnotations(viewRef.current);
  }, [highlights, openThreadId, syncAnnotations]);

  useEffect(() => {
    controlsRef.current = {
      goTo: (anchor) => {
        if (anchor.format === 'epub') void viewRef.current?.goTo(anchor.cfi);
      },
    };
    return () => {
      controlsRef.current = null;
    };
  }, [controlsRef]);

  // The keys work on the page around the book; the chapter's own document gets them on load.
  useEffect(() => listenForPageKeys(window, turnPage), [turnPage]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;
    let view: View | null = null;
    let unwatch: (() => void) | undefined;
    // Whether the last press in the section ended where it started; the end of a drag is not a tap.
    let lastReleaseWasTap = false;
    // Whether the last tap opened a highlight, which a tap zone then leaves alone.
    let tapOpenedHighlight = false;
    (async () => {
      const [, { Overlayer }] = await Promise.all([
        import('foliate-js/view.js'),
        import('foliate-js/overlayer.js'),
      ]);
      if (cancelled) return;
      view = document.createElement('foliate-view') as View;
      view.style.cssText = 'display:block;width:100%;height:100%';
      // foliate also reports the same place again (after a tap, say): only a new place is a move.
      let shownCfi: string | null = null;
      view.addEventListener('relocate', (e) => {
        const { cfi, range, fraction, tocItem } = (e as CustomEvent<RelocateDetail>).detail;
        const current = e.currentTarget as View;
        setCfi(cfi);
        const text = textOnPage(range);
        const section = current.renderer.getContents().find((c) => c.doc === range.startContainer.ownerDocument);
        setEnds(pageEnds(text && section ? current.getCFI(section.index, text) : cfi));
        if (typeof fraction === 'number') setFraction(fraction);
        setTocId(tocItem?.id ?? null);
        if (shownCfi !== null && cfi !== shownCfi) onMoveRef.current?.();
        shownCfi = cfi;
      });
      view.addEventListener('load', (e) => {
        const { doc, index } = (e as CustomEvent<SectionLoadDetail>).detail;
        const current = e.currentTarget as View;
        unwatch?.();
        onSelectionRef.current(null);
        const unwatchSelection = watchSelection(doc, (range) => {
          const selection = range && captureEpubSelection(range, bookId, index, current.getCFI(index, range));
          onSelectionRef.current(selection, range ? boxInViewport(range) : undefined);
        });
        const unwatchTaps = watchTaps(doc, (tap) => {
          lastReleaseWasTap = tap;
          tapOpenedHighlight = false;
        });
        // A tap on a Thread marker opens its threads (a mouse click too); the tap zones then leave it alone.
        const onMarkerTap = (e: MouseEvent) => {
          const marker = lastReleaseWasTap ? markerAt(e.clientX, e.clientY) : undefined;
          if (!marker) return;
          tapOpenedHighlight = true;
          const threads = marker.threadIds.flatMap((id) => highlightsRef.current.filter((h) => h.threadId === id));
          const frame = doc.defaultView?.frameElement?.getBoundingClientRect();
          const target = markerTarget(marker, markersRef.current.lane);
          const dx = frame?.left ?? 0;
          const dy = frame?.top ?? 0;
          onHighlightTapRef.current(threads, {
            top: target.top + dy,
            bottom: target.bottom + dy,
            left: target.left + dx,
            right: target.right + dx,
          });
        };
        doc.addEventListener('click', onMarkerTap);
        const unwatchPageTaps = watchPageTaps(doc, (e) => {
          const host = hostRef.current;
          const frame = doc.defaultView?.frameElement;
          if (tapOpenedHighlight || !host || !frame) return;
          // The tap's x is inside the chapter's iframe, which is as wide as all its pages.
          const x = frame.getBoundingClientRect().left + e.clientX;
          const action = zoneAction(x, host.getBoundingClientRect());
          if (action === 'controls') setControlsShown((shown) => !shown);
          else void (action === 'left' ? current.goLeft() : current.goRight());
        });
        // A click in the text moves the focus into the chapter's iframe, so its keys come from there.
        const unwatchKeys = listenForPageKeys(doc, turnPage);
        // Over a highlight the pointer says it can be clicked; a note highlight is reported for its hint.
        let hoveredValue: string | null = null;
        const onMouseMove = (e: MouseEvent) => {
          if (!canHoverRef.current) return;
          const shown = current.renderer.getContents().find((c) => c.doc === doc);
          const [value, range] = (e.buttons === 0 && shown?.overlayer?.hitTest({ x: e.clientX, y: e.clientY })) || [];
          const group = value ? drawnRef.current.get(value) : undefined;
          const overMarker = e.buttons === 0 && markerAt(e.clientX, e.clientY);
          doc.documentElement.style.cursor = group || overMarker ? 'pointer' : '';
          if ((value ?? null) === hoveredValue) return;
          hoveredValue = value ?? null;
          const note = group?.findLast((h) => h.kind === 'note') ?? null;
          onHighlightHoverRef.current?.(note, note && range ? boxInViewport(range) : undefined);
        };
        const onMouseLeave = () => {
          if (hoveredValue === null) return;
          hoveredValue = null;
          onHighlightHoverRef.current?.(null);
        };
        doc.addEventListener('mousemove', onMouseMove);
        doc.documentElement.addEventListener('mouseleave', onMouseLeave);
        unwatch = () => {
          unwatchSelection();
          unwatchTaps();
          unwatchPageTaps();
          unwatchKeys();
          doc.removeEventListener('click', onMarkerTap);
          doc.removeEventListener('mousemove', onMouseMove);
          doc.documentElement.removeEventListener('mouseleave', onMouseLeave);
        };
      });
      // Each shown section gets a fresh overlay: draw its highlights again.
      view.addEventListener('create-overlay', (e) => {
        const current = e.currentTarget as View;
        threadRectsRef.current.clear();
        scheduleMarkers();
        for (const value of drawnRef.current.keys()) {
          current.addAnnotation({ value }).catch(() => undefined);
        }
      });
      view.addEventListener('draw-annotation', (e) => {
        const { draw, annotation } = (e as CustomEvent<DrawAnnotationDetail>).detail;
        const group = drawnRef.current.get(annotation.value);
        if (!group) return;
        // The open thread's wash at the bottom, then the fills, so a thread underline on the same words stays on top.
        const ordered = [...group.filter((h) => h.kind === 'note'), ...group.filter((h) => h.kind === 'thread')];
        const threaded = ordered.at(-1)?.kind === 'thread';
        const open = group.some((h) => h.threadId !== null && h.threadId === drawnOpenRef.current);
        // The newest note with words in it gets the mark.
        const noted = group.findLast((h) => h.kind === 'note' && h.note);
        // Called again with new boxes each time foliate redraws (a new layout), so the markers follow.
        draw((rects) => {
          if (threaded) threadRectsRef.current.set(annotation.value, rects);
          else threadRectsRef.current.delete(annotation.value);
          scheduleMarkers();
          const g = document.createElementNS(SVG_NS, 'g');
          if (open) g.append(wash(rects));
          for (const h of ordered) {
            if (h.kind === 'note') {
              g.append(Overlayer.highlight(rects, { color: HIGHLIGHT_HEX[h.color] }));
              continue;
            }
            // The fill attribute cannot read a CSS variable; the style can, so it follows the theme.
            const underline = Overlayer.underline(rects, { width: 1 });
            underline.style.fill = THREAD_UNDERLINE;
            g.append(underline);
          }
          const mark = noted && noteMark(rects, HIGHLIGHT_HEX[noted.color]);
          if (mark) g.append(mark);
          return g;
        });
      });
      view.addEventListener('show-annotation', (e) => {
        if (!lastReleaseWasTap) return;
        const { value, range } = (e as CustomEvent<ShowAnnotationDetail>).detail;
        const group = drawnRef.current.get(value);
        if (!group) return;
        tapOpenedHighlight = true;
        onHighlightTapRef.current([...group].reverse(), boxInViewport(range));
      });
      host.append(view);
      await view.open(fileUrl);
      if (cancelled) return;
      // Opening numbers the contents entries, which is how `relocate` names the current one.
      setContents(epubContents(view.book.toc));
      view.renderer.setAttribute('flow', 'paginated');
      styleReader(view, lookRef.current);
      await view.init({ lastLocation: initialCfi, showTextStart: true });
      viewRef.current = view;
      syncAnnotations(view);
    })().catch(() => setError(true));
    return () => {
      cancelled = true;
      unwatch?.();
      viewRef.current = null;
      drawnRef.current = new Map();
      threadRectsRef.current = new Map();
      cancelAnimationFrame(markerFrameRef.current);
      markerFrameRef.current = 0;
      view?.close();
      view?.remove();
    };
  }, [bookId, fileUrl, initialCfi, syncAnnotations, scheduleMarkers, markerAt, turnPage]);

  useEffect(() => {
    if (viewRef.current) styleReader(viewRef.current, look);
  }, [look, theme]);

  const currentId = (tocId !== null && contents?.shownFor.get(tocId)) || null;
  // The top bar's chapter; undefined until the contents are read.
  const chapter = contents ? (findItem(contents.items, currentId)?.item.label ?? null) : undefined;

  // Saved from here, not from `relocate`, whose listener cannot see the chapter once the contents load.
  useEffect(() => {
    if (cfi !== null) save({ cfi }, fraction, chapter);
  }, [cfi, fraction, chapter, save]);

  const marked = bookmark.bookmark?.location;
  const outline = {
    items: contents?.items ?? null,
    currentId,
    onGo: (item: ContentsItem) => {
      if (item.target && 'href' in item.target) void viewRef.current?.goTo(item.target.href);
    },
    emptyText: 'No contents in this book',
  };

  return (
    <div className="flex h-dvh flex-col">
      <ReaderTopBar
        title={title}
        chapter={chapter ?? null}
        contents={<ContentsOutline {...outline} placement="bar" />}
        highlightsOpen={highlightsOpen}
        onHighlights={onHighlights}
        className={hideControls}
      >
        <ReadingSettings>
          <TypographyOptions
            typeface={typeface}
            onTypeface={setTypeface}
            fontSize={fontSize}
            onFontSize={setFontSize}
            lineSpacing={lineSpacing}
            onLineSpacing={setLineSpacing}
            lineWidth={lineWidth}
            onLineWidth={setLineWidth}
          />
          {languageOptions}
        </ReadingSettings>
        <BookmarkButton
          {...bookmark}
          place={
            ends && fraction !== null
              ? { location: { cfi: ends.first }, progress: Math.min(Math.max(fraction, 0), 1), chapter: chapter ?? null }
              : null
          }
          here={ends !== null && marked !== undefined && 'cfi' in marked && isOnPage(marked.cfi, ends)}
        />
      </ReaderTopBar>
      {status}
      {error && (
        <p role="alert" className="p-4 text-sm text-red-600">
          Could not open this EPUB.
        </p>
      )}
      {/* The ☰ button's 18px icon is 13px into its 44px box: line the icon up with the text. */}
      <ContentsRail
        {...outline}
        top={TEXT_TOP - 13}
        className="group"
        outlineClassName={hideControls}
      >
        <PageTurnEdge direction="previous" onClick={() => turnPage(-1)} className={hideControls} />
        {/* Note highlights are drawn by foliate at this opacity: the theme's tint strength. */}
        <div
          ref={hostRef}
          className="min-w-0 flex-1 [--overlayer-highlight-opacity:var(--highlight-alpha)]"
        />
        <PageTurnEdge direction="next" onClick={() => turnPage(1)} className={hideControls} />
      </ContentsRail>
      <ProgressFooter fraction={fraction} className={hideControls} />
    </div>
  );
}
