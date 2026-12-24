/**
 * Unsaved note text, kept in this browser when the note editor closes without Save, so reopening
 * the highlight brings it back. Only this browser has it: another device, or cleared site data,
 * starts from the saved note. Every call is safe when storage is blocked; it just keeps nothing.
 */

const key = (highlightId: string) => `hmr.noteDraft.${highlightId}`;

/** The draft for this highlight, or null when there is none. */
export function readDraft(highlightId: string): string | null {
  try {
    return localStorage.getItem(key(highlightId));
  } catch {
    return null;
  }
}

/**
 * Keeps `text` as the highlight's draft when it differs from the saved note; an empty box, or
 * text that matches the saved note, leaves no draft.
 */
export function keepDraft(highlightId: string, text: string, saved: string | null): void {
  try {
    if (text.trim() === '' || text.trim() === (saved ?? '').trim()) localStorage.removeItem(key(highlightId));
    else localStorage.setItem(key(highlightId), text);
  } catch {
    // the draft is just not kept
  }
}

export function dropDraft(highlightId: string): void {
  try {
    localStorage.removeItem(key(highlightId));
  } catch {
    // nothing to drop
  }
}
