import type { HighlightColor } from '@/lib/types';

/**
 * The highlight palette, the one place these colours live. The menu dots use them as they are;
 * note highlights draw them over the text at the theme's `--highlight-alpha`, so the dot and the
 * tint are the same colour.
 */
export const HIGHLIGHT_HEX: Record<HighlightColor, string> = {
  yellow: '#F2CC4D',
  green: '#8CC79A',
  blue: '#8DB8DE',
  pink: '#E7A3BF',
};
/**
 * Threads are drawn in the theme's accent, whatever colour they were saved with, so they never
 * look like a note: a faint underline under their words, a marker in the margin, and a wash
 * behind the words of the one open in the panel.
 */
export const THREAD_UNDERLINE = 'color-mix(in srgb, var(--accent) 45%, transparent)';
export const THREAD_MARKER = 'var(--accent)';
export const THREAD_WASH = 'var(--accent-tint)';
/** The note mark's icon, drawn on a highlight colour (always light), so the same dark ink in every theme. */
export const NOTE_MARK_INK = '#1F1D1A';
