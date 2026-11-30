/** A box on screen, in viewport pixels. */
export type ScreenBox = { top: number; bottom: number; left: number; right: number };

export type CardPlace = {
  left: number;
  top: number;
  /** Which side of the box the card is on; its pointer is on the other edge. */
  side: 'below' | 'above';
  /** Where the pointer sits along the card, from its left edge: over the box's centre. */
  pointerX: number;
};

type Options = {
  /** The card's size. */
  width: number;
  height: number;
  /** The visible area: the window, less an on-screen keyboard. */
  viewportWidth: number;
  viewportHeight: number;
  /** Between the box and the card. */
  gap?: number;
  /** How close the card may come to the edges of the visible area. */
  gutter?: number;
};

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));

/**
 * Where a card hangs from a box (a highlight): under it when it fits, else over it, else on
 * whichever side has more room, kept inside the visible area. Sideways it centres on the box and
 * slides to stay `gutter` inside the edges; its pointer stays over the box.
 */
export function placeCard(box: ScreenBox, { width, height, viewportWidth, viewportHeight, gap = 12, gutter = 16 }: Options): CardPlace {
  const below = box.bottom + gap;
  const above = box.top - gap - height;
  const fitsBelow = below + height <= viewportHeight - gutter;
  const fitsAbove = above >= gutter;
  const side = fitsBelow || (!fitsAbove && viewportHeight - box.bottom >= box.top) ? 'below' : 'above';
  const top = clamp(side === 'below' ? below : above, gutter, viewportHeight - gutter - height);
  const centre = (box.left + box.right) / 2;
  const left = clamp(centre - width / 2, gutter, viewportWidth - gutter - width);
  const pointerX = clamp(centre - left, 20, width - 20);
  return { left, top, side, pointerX };
}
