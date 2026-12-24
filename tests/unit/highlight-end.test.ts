import { describe, expect, it } from 'vitest';
import { highlightEnd } from '../../src/lib/reader/highlight-end';

const rect = (x: number, y: number, w: number, h = 0.02) => ({ x, y, w, h });

describe('highlightEnd', () => {
  it('is the right end of the last line, whatever order the rects come in', () => {
    // Three lines; the last line comes in two pieces, and the text layer lists it before line two's end.
    const rects = [
      rect(0.5, 0.1, 0.4),
      rect(0.1, 0.13, 0.3),
      rect(0.45, 0.16, 0.2), // the last line's right-hand piece, listed early
      rect(0.4, 0.13, 0.5), // line two's end, listed last
      rect(0.1, 0.16, 0.3),
    ];
    expect(highlightEnd(rects)).toEqual({ x: 0.65, y: 0.16 });
  });

  it('takes the highest top of the pieces on the last line', () => {
    expect(highlightEnd([rect(0.1, 0.301, 0.2), rect(0.3, 0.3, 0.2)])).toEqual({ x: 0.5, y: 0.3 });
  });

  it('is null without rects', () => {
    expect(highlightEnd([])).toBeNull();
  });
});
