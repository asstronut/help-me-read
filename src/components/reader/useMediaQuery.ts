'use client';

import { useCallback, useSyncExternalStore } from 'react';

/** Whether the media query matches now; false on the server and in the first render. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => list.removeEventListener('change', onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** A mouse or trackpad: something that can hover. */
export const MOUSE = '(hover: hover) and (pointer: fine)';
/** A touch screen (a phone or a tablet): the main pointer is a finger. */
export const TOUCH = '(pointer: coarse)';
/** Wider than a phone (Tailwind's `sm`). */
export const SM = '(min-width: 640px)';
/** Wide enough for the side panels to sit beside the book rather than over it (Tailwind's `md`). */
export const BESIDE = '(min-width: 768px)';
