export type BookFormat = 'pdf' | 'epub';
export type Rect = { x: number; y: number; w: number; h: number }; // 0..1 of page
export type Anchor =
  | { format: 'pdf'; page: number; rects: Rect[] }
  | { format: 'epub'; cfi: string };
export type ReadingLocation = { page: number } | { cfi: string };
/** The place the reader marked as read up to, one per book at most. It moves only when they set it. */
export type Bookmark = {
  location: ReadingLocation;
  /** How far through the book it is, 0 to 1. */
  progress: number;
  /** The chapter it is in; null when no contents entry covers it. */
  chapter: string | null;
};
export type Segment = { seq: number; label: string; paragraphs: string[] };
export type ReaderSelection = {
  bookId: string;
  segmentSeq: number;
  text: string;
  prefix: string;
  anchor: Anchor;
};
export const ACTIONS = ['translate', 'define', 'explain', 'simplify', 'ask'] as const;
export type Action = (typeof ACTIONS)[number];
export type MenuItem = Action | 'vocab';
export type ContextScope = 'page' | 'book';
export type HighlightColor = 'yellow' | 'green' | 'blue' | 'pink';
export type Theme = 'light' | 'dark' | 'sepia';

export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
/** The longest title a reader can give a Book when renaming it. */
export const MAX_TITLE_CHARS = 300;
export const ACCEPTED_EXTENSIONS = ['.pdf', '.epub'] as const;
export const MAX_SELECTION_WORDS = 2000;
export const EPUB_CONTEXT_WORDS = 400;
export const PREFIX_CHARS = 200;
export const MAX_SEGMENT_BATCH = 50;
export const DEFAULT_MONTHLY_CAP_USD = 10;
export const HIGHLIGHT_COLORS: readonly HighlightColor[] = ['yellow', 'green', 'blue', 'pink'];
export const THEMES: readonly Theme[] = ['light', 'dark', 'sepia'];

export const estimateTokens = (chars: number): number => Math.ceil(chars / 4);

export type HighlightView = {
  id: string;
  kind: 'note' | 'thread';
  color: HighlightColor;
  anchor: Anchor;
  /** The highlighted text. */
  quote: string;
  /** The label of the segment (chapter, or "Page n" in a PDF) it is in; null until the book's text is prepared. */
  segmentLabel: string | null;
  threadId: string | null;
  /** The thread's action, for a thread highlight. */
  threadAction: Action | null;
  note: string | null;
};
