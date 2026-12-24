'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { placeName } from '@/lib/reader/bookmark';
import type { Bookmark } from '@/lib/types';
import { NOTICE_MS, UNDO_MS } from './toast-times';

const SAVE_TIMEOUT_MS = 10_000;

type SaveResult = 'saved' | 'failed' | 'signed-out';

/** What a toast says; with `undo`, it offers to put that bookmark (or none) back. */
type BookmarkNotice = { text: string; undo?: { to: Bookmark | null } };

type BookmarkProblem = { text: string; retry?: () => void };

/** Sets the bookmark on the server, or removes it with null. Never rejects. */
async function saveBookmark(bookId: string, bookmark: Bookmark | null): Promise<SaveResult> {
  try {
    const res = await fetch(`/api/books/${bookId}/bookmark`, {
      ...(bookmark
        ? {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              ...bookmark.location,
              progress: bookmark.progress,
              chapter: bookmark.chapter,
            }),
          }
        : { method: 'DELETE' }),
      // A save sent as the page goes away still arrives.
      keepalive: true,
      signal: AbortSignal.timeout(SAVE_TIMEOUT_MS),
    });
    if (res.ok) return 'saved';
    return res.status === 401 || res.status === 403 ? 'signed-out' : 'failed';
  } catch {
    return 'failed';
  }
}

/**
 * The book's bookmark. A change shows at once and is saved behind it; when the save fails the
 * bookmark goes back to what the server has and `problem` says so. Saves run one after another,
 * so Undo pressed quickly cannot be overtaken by the change it undoes.
 */
export function useBookmark(bookId: string) {
  const [bookmark, setBookmark] = useState<Bookmark | null>(null);
  const [notice, setNotice] = useState<BookmarkNotice | null>(null);
  const [problem, setProblem] = useState<BookmarkProblem | null>(null);
  const onServer = useRef<Bookmark | null>(null);
  const queue = useRef(Promise.resolve());
  const asked = useRef(0);
  const answered = useRef(0);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), notice.undo ? UNDO_MS : NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  // The reader is kept, hidden, while the Library shows: a toast must not be there on the way back.
  useEffect(() => () => setNotice(null), []);

  /** Takes the bookmark the server sent with the book, unless a change is still on its way there. */
  const load = useCallback((fromServer: Bookmark | null) => {
    if (asked.current !== answered.current) return;
    onServer.current = fromServer;
    setBookmark(fromServer);
  }, []);

  function change(to: Bookmark | null, said: BookmarkNotice | null) {
    const n = ++asked.current;
    setBookmark(to);
    setNotice(said);
    setProblem(null);
    queue.current = queue.current.then(async () => {
      const result = await saveBookmark(bookId, to);
      answered.current = n;
      if (result === 'saved') onServer.current = to;
      // A later change is already showing, and its own save decides what stays.
      if (result === 'saved' || n !== asked.current) return;
      setBookmark(onServer.current);
      setNotice(null);
      setProblem(
        result === 'signed-out'
          ? { text: 'Signed out — bookmark not saved' }
          : { text: 'Could not save the bookmark.', retry: () => change(to, said) },
      );
    });
  }

  /** Marks the place: the first bookmark, or the one there is moved to it. */
  function set(place: Bookmark) {
    const name = placeName(place);
    if (bookmark) {
      change(place, {
        text: name ? `Bookmark moved to ${name}` : 'Bookmark moved here',
        undo: { to: bookmark },
      });
    } else {
      change(place, { text: name ? `Bookmarked ${name}` : 'Bookmarked this page' });
    }
  }

  const remove = () => change(null, { text: 'Bookmark removed', undo: { to: bookmark } });

  const undo = () => {
    if (notice?.undo) change(notice.undo.to, null);
  };

  const say = (text: string) => setNotice({ text });

  return { bookmark, load, set, remove, undo, say, notice, problem };
}
