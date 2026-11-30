import { describe, expect, it } from 'vitest';
import { placeCard } from '../../src/lib/reader/place-card';

const view = { width: 320, height: 200, viewportWidth: 1280, viewportHeight: 800 };

describe('placeCard', () => {
  it('hangs under the box, centred on it, when there is room', () => {
    const place = placeCard({ top: 100, bottom: 120, left: 600, right: 680 }, view);
    expect(place).toEqual({ side: 'below', top: 132, left: 480, pointerX: 160 });
  });

  it('flips above a box near the bottom of the screen', () => {
    const place = placeCard({ top: 700, bottom: 720, left: 600, right: 680 }, view);
    expect(place.side).toBe('above');
    expect(place.top).toBe(700 - 12 - 200);
  });

  it('slides inside the right edge and keeps its pointer over the box', () => {
    const place = placeCard({ top: 100, bottom: 120, left: 1200, right: 1240 }, view);
    expect(place.left).toBe(1280 - 16 - 320);
    expect(place.pointerX).toBe(1220 - place.left);
  });

  it('stays on screen when neither side fits, on the side with more room', () => {
    const place = placeCard({ top: 120, bottom: 140, left: 100, right: 200 }, { ...view, viewportHeight: 300 });
    expect(place.side).toBe('below');
    expect(place.top).toBe(300 - 16 - 200);
  });

  it('keeps the pointer off the rounded corners', () => {
    const place = placeCard({ top: 100, bottom: 120, left: 0, right: 4 }, view);
    expect(place.left).toBe(16);
    expect(place.pointerX).toBe(20);
  });
});
