import type { Anchor } from '@/lib/types';

/** The words on a button that goes to a highlight: its page in a PDF, its chapter in an EPUB. */
export function goToLabel(anchor: Anchor, segmentLabel: string | null): string {
  if (anchor.format === 'pdf') return `Go to page ${anchor.page}`;
  return segmentLabel ? `Go to ${segmentLabel}` : 'Go to highlight';
}
