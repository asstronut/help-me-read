import type { ReactNode } from 'react';

type Props = {
  /** The point the hint sits above, in viewport pixels: the middle of the top of what it is about. */
  at: { x: number; y: number };
  /** An optional icon before the words, from `./icons`. */
  icon?: ReactNode;
  children: ReactNode;
};

/**
 * A small label that floats just above something the mouse is over, saying what a click does
 * there ("Add a note"). It is not a control: nothing in it can be clicked or focused, so it has
 * no 44px target, and it never takes the pointer from what is under it. Screen readers skip it;
 * what it says must also be reachable another way.
 */
export function Hint({ at, icon, children }: Props) {
  return (
    <span
      aria-hidden="true"
      style={{ left: at.x, top: at.y }}
      className="pointer-events-none fixed z-40 flex h-6 -translate-x-1/2 -translate-y-[calc(100%+6px)] items-center gap-1 rounded-md border border-rule bg-surface px-2 font-sans text-[11px] leading-none whitespace-nowrap text-ink shadow-[0_4px_12px_var(--shadow)]"
    >
      {icon}
      {children}
    </span>
  );
}
