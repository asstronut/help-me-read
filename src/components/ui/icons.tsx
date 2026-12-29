import type { ReactNode, SVGProps } from 'react';

type IconProps = Omit<SVGProps<SVGSVGElement>, 'children'> & { size?: number };

/**
 * A line icon drawn in the current text colour. Icons are decoration: the button or link around
 * one carries its accessible name.
 */
function Icon({ size = 18, children, ...props }: IconProps & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      {children}
    </svg>
  );
}

export const ChevronLeftIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M15 18l-6-6 6-6" />
  </Icon>
);

export const ChevronRightIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M9 6l6 6-6 6" />
  </Icon>
);

export const ChevronDownIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M6 9l6 6 6-6" />
  </Icon>
);

/** Three lines, the last one short: the contents outline. */
export const MenuIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M4 6h16M4 12h16M4 18h10" />
  </Icon>
);

export const BookmarkIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M6 4h12v16l-6-4-6 4z" />
  </Icon>
);

/** Three rows with a dot before each: the highlights and threads panel. */
export const ListIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" />
  </Icon>
);

export const CloseIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M6 6l12 12M18 6L6 18" />
  </Icon>
);

export const RefreshIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M20 12a8 8 0 1 1-2.34-5.66L20 8.5M20 4v4.5h-4.5" />
  </Icon>
);

export const PlusIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M12 5v14M5 12h14" />
  </Icon>
);

export const MinusIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M5 12h14" />
  </Icon>
);

/** Three dots in a row (⋯): more actions. */
export const MoreIcon = (props: IconProps) => (
  <Icon fill="currentColor" stroke="none" {...props}>
    <circle cx="5" cy="12" r="1.6" />
    <circle cx="12" cy="12" r="1.6" />
    <circle cx="19" cy="12" r="1.6" />
  </Icon>
);

/** Three dots stacked: the options for one item, in its corner. */
export const MoreVerticalIcon = (props: IconProps) => (
  <Icon fill="currentColor" stroke="none" {...props}>
    <circle cx="12" cy="5" r="1.6" />
    <circle cx="12" cy="12" r="1.6" />
    <circle cx="12" cy="19" r="1.6" />
  </Icon>
);

/** An arrow pointing right: go there. */
export const ArrowRightIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M5 12h14M13 6l6 6-6 6" />
  </Icon>
);

/** An arrow pointing up: send. */
export const ArrowUpIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M12 19V5M6 11l6-6 6 6" />
  </Icon>
);

/** A tick: done. */
export const CheckIcon = (props: IconProps) => (
  <Icon strokeWidth={2} {...props}>
    <path d="M5 12l5 5 9-10" />
  </Icon>
);

/** A magnifying glass: search. */
export const SearchIcon = (props: IconProps) => (
  <Icon {...props}>
    <circle cx="11" cy="11" r="6" />
    <path d="M20 20l-4.5-4.5" />
  </Icon>
);

/** An arrow down onto a line: download. */
export const DownloadIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />
  </Icon>
);

/** A page with a folded corner: a note. */
export const NoteIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M5 4h14v11l-5 5H5z" />
    <path d="M14 20v-5h5" />
  </Icon>
);

/** A speech bubble's outline, in the icons' 24px box; the EPUB reader draws it into its own SVG too. */
export const THREAD_ICON_PATH = 'M4 5h16v11h-9l-5 4v-4H4z';

/** A speech bubble: a Thread. */
export const ThreadIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d={THREAD_ICON_PATH} />
  </Icon>
);

/** Two speech bubbles, one behind the other: the part that shows of the one behind (filled), and the one in front (drawn as a line). */
export const THREADS_ICON_PATHS = {
  behind: 'M4.2 3h10.3a2 2 0 0 1 2 2v1.8H8.2A2.2 2.2 0 0 0 6 9v6.6l-1.6-2.2h-.2a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z',
  front: 'M8.7 9.5h12.5v8.6h-7l-3.9 3.1v-3.1H8.7z',
};

/** Two speech bubbles: several Threads. */
export const ThreadsIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d={THREADS_ICON_PATHS.behind} fill="currentColor" stroke="none" />
    <path d={THREADS_ICON_PATHS.front} />
  </Icon>
);
