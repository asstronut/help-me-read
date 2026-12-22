'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { IconButton } from '@/components/ui/IconButton';
import { MenuItem } from '@/components/ui/MenuItem';
import { Popover } from '@/components/ui/Popover';
import { TapCatcher } from '@/components/ui/TapCatcher';
import { cn } from '@/components/ui/cn';
import { BookmarkIcon } from '@/components/ui/icons';
import { placeName, shortPlaceName } from '@/lib/reader/bookmark';
import type { Bookmark } from '@/lib/types';
import { BELOW_TOP_BAR } from './ReaderTopBar';
import { SM, useMediaQuery } from './useMediaQuery';

/** The book's bookmark and what the reader can do with it. */
export type BookmarkActions = {
  bookmark: Bookmark | null;
  /** Marks this place, moving the bookmark when there is one. */
  onSet: (place: Bookmark) => void;
  onRemove: () => void;
  onGo: () => void;
};

type Props = BookmarkActions & {
  /** The page the reader is on, as a bookmark; null until the book is open. */
  place: Bookmark | null;
  /** Whether the bookmark is on that page. */
  here: boolean;
};

/**
 * The reader's one bookmark in this book. The first press sets it, with no menu. After that the
 * button opens a menu: go to it, move it here, remove it, or only the last on the bookmarked page.
 * The icon is filled on the bookmarked page alone; anywhere else it is the plain outline.
 */
export function BookmarkButton({ bookmark, onSet, onRemove, onGo, place, here }: Props) {
  // The page the menu was opened on: a turn away from it closes the menu.
  const [openOn, setOpenOn] = useState<string | number | null>(null);
  const page = place && ('page' in place.location ? place.location.page : place.location.cfi);
  if (openOn !== null && openOn !== page) setOpenOn(null);
  const open = openOn !== null && openOn === page && bookmark !== null;
  const sheet = !useMediaQuery(SM);
  const button = useRef<HTMLButtonElement>(null);
  const items = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const titleId = useId();

  useEffect(() => {
    if (open) items.current?.querySelector('button')?.focus();
  }, [open]);

  function close(refocus: boolean) {
    setOpenOn(null);
    if (refocus) button.current?.focus();
  }

  function pick(action: () => void) {
    close(true);
    action();
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Tab') {
      // On to the button after this one, as if the menu had not been there.
      close(true);
      return;
    }
    const rows = [...e.currentTarget.querySelectorAll('button')];
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    rows[(to + rows.length) % rows.length].focus();
  }

  const name = bookmark && placeName(bookmark);
  const short = bookmark && shortPlaceName(bookmark);
  const row = cn('min-w-0', sheet && 'h-12 text-[15px]');
  const menu = open && (
    <>
      <div id={titleId} className="px-3 pt-2 pb-1.5 text-xs text-muted">
        Bookmark
      </div>
      <div
        ref={items}
        id={menuId}
        role="menu"
        aria-orientation="vertical"
        aria-labelledby={titleId}
        onKeyDown={onKeyDown}
        className="flex flex-col"
      >
        {!here && (
          <>
            <MenuItem role="menuitem" className={row} onClick={() => pick(onGo)}>
              <span className="min-w-0 truncate">
                Go to bookmark{short && <span className="text-muted">{` – ${short}`}</span>}
              </span>
            </MenuItem>
            <MenuItem role="menuitem" className={row} onClick={() => pick(() => place && onSet(place))}>
              Move bookmark here
            </MenuItem>
          </>
        )}
        <MenuItem role="menuitem" tone="danger" className={row} onClick={() => pick(onRemove)}>
          Remove bookmark
        </MenuItem>
      </div>
    </>
  );

  return (
    <div className={cn('relative font-sans', open && 'z-45')}>
      <IconButton
        ref={button}
        aria-label={!bookmark ? 'Bookmark this page' : name ? `Bookmark, ${name}` : 'Bookmark'}
        title={bookmark ? undefined : 'Bookmark this page'}
        aria-haspopup={bookmark ? 'menu' : undefined}
        aria-expanded={bookmark ? open : undefined}
        aria-controls={open ? menuId : undefined}
        disabled={!place}
        onClick={() => {
          if (!place) return;
          if (!bookmark) onSet(place);
          else setOpenOn(open ? null : page);
        }}
      >
        <BookmarkIcon className={here ? 'text-accent' : undefined} fill={here ? 'currentColor' : 'none'} />
      </IconButton>
      {menu && !sheet && (
        <>
          {/* The EPUB text is an iframe, which keeps a click on it from the popover. */}
          {place && 'cfi' in place.location && (
            <TapCatcher onTap={() => close(false)} className={BELOW_TOP_BAR} />
          )}
          <Popover
            onClose={(reason) => close(reason === 'escape')}
            className="w-max max-w-[300px] min-w-56 p-1.5 text-sm"
          >
            {menu}
          </Popover>
        </>
      )}
      {menu && sheet && <BookmarkSheet onClose={close}>{menu}</BookmarkSheet>}
    </div>
  );
}

/** The menu on a phone: a sheet from the bottom, over a dimmed book. */
function BookmarkSheet({
  onClose,
  children,
}: {
  onClose: (refocus: boolean) => void;
  children: ReactNode;
}) {
  return (
    <>
      <TapCatcher onTap={() => onClose(false)} className="bg-shadow" />
      <div
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose(true);
        }}
        className="motion-rise fixed inset-x-0 bottom-0 rounded-t-[20px] border-t border-rule bg-surface px-2 pt-2.5 pb-7 text-ink shadow-[0_-8px_30px_var(--shadow)]"
      >
        <div aria-hidden="true" className="mx-auto h-1 w-9 rounded-sm bg-rule" />
        {children}
      </div>
    </>
  );
}
