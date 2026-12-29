import { describe, expect, it } from 'vitest';
import { MIN_LANE, threadMarkers, type Box } from '../../src/components/reader/thread-markers';

// Lines of text 20px tall, 30px apart, in one column whose text starts at x = 40.
const line = (n: number, left = 60, right = 200, height = 20): Box => ({
  left,
  right,
  top: 100 + n * 30,
  bottom: 100 + n * 30 + height,
});
const oneColumn = (lane = 24) => () => ({ left: 40, lane });

describe('threadMarkers', () => {
  it('puts one marker beside the line a Thread starts on', () => {
    expect(threadMarkers([{ id: 'a', rects: [line(2)] }], oneColumn())).toEqual([
      { top: 160, bottom: 180, column: { left: 40, lane: 24 }, threadIds: ['a'] },
    ]);
  });

  it('gives two Threads on one line one marker, the most recent first', () => {
    const markers = threadMarkers(
      [
        { id: 'older', rects: [line(0, 60, 100)] },
        { id: 'newer', rects: [line(0, 150, 220)] },
      ],
      oneColumn(),
    );
    expect(markers).toHaveLength(1);
    expect(markers[0].threadIds).toEqual(['newer', 'older']);
  });

  it('marks a Thread across two lines on its first line only', () => {
    expect(threadMarkers([{ id: 'a', rects: [line(3, 120), line(4, 40, 90)] }], oneColumn())).toEqual([
      { top: 190, bottom: 210, column: { left: 40, lane: 24 }, threadIds: ['a'] },
    ]);
  });

  it('gives Threads on adjacent lines a marker each', () => {
    const markers = threadMarkers(
      [
        { id: 'a', rects: [line(1)] },
        { id: 'b', rects: [line(2)] },
      ],
      oneColumn(),
    );
    expect(markers.map((m) => m.threadIds)).toEqual([['a'], ['b']]);
  });

  it('keeps a taller piece of a line (a larger word) on that line', () => {
    // A 30px tall piece and a 20px one sharing their bottom: 20px of overlap, more than half of 20.
    const tall = { left: 60, right: 100, top: 90, bottom: 120 };
    const short = { left: 150, right: 200, top: 100, bottom: 120 };
    const markers = threadMarkers(
      [
        { id: 'a', rects: [tall] },
        { id: 'b', rects: [short] },
      ],
      oneColumn(),
    );
    expect(markers.map((m) => m.threadIds)).toEqual([['b', 'a']]);
  });

  it('keeps lines of different heights apart when they only touch', () => {
    // A 30px line, then a 16px line overlapping it by 6px: less than half of 16.
    const markers = threadMarkers(
      [
        { id: 'a', rects: [{ left: 60, right: 100, top: 100, bottom: 130 }] },
        { id: 'b', rects: [{ left: 60, right: 100, top: 124, bottom: 140 }] },
      ],
      oneColumn(),
    );
    expect(markers.map((m) => m.threadIds)).toEqual([['a'], ['b']]);
  });

  it('gives the same line in two columns a marker each, beside its own column', () => {
    // Two columns: text from x = 40 and from x = 400.
    const twoColumns = ({ left }: Box) => ({ left: left < 380 ? 40 : 400, lane: 24 });
    const markers = threadMarkers(
      [
        { id: 'left', rects: [line(0, 60, 200)] },
        { id: 'right', rects: [line(0, 420, 560)] },
      ],
      twoColumns,
    );
    expect(markers.map((m) => [m.column.left, m.threadIds])).toEqual([
      [40, ['left']],
      [400, ['right']],
    ]);
  });

  it('draws no markers in a margin narrower than a marker', () => {
    expect(threadMarkers([{ id: 'a', rects: [line(0)] }], oneColumn(MIN_LANE - 1))).toEqual([]);
    expect(threadMarkers([{ id: 'a', rects: [line(0)] }], oneColumn(MIN_LANE))).toHaveLength(1);
    // An EPUB's narrow line width in a 1280px window.
    expect(threadMarkers([{ id: 'a', rects: [line(0)] }], oneColumn(18.967))).toHaveLength(1);
  });
});
