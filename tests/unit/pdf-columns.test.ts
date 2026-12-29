import { describe, expect, it } from 'vitest';
import { columnAt, pageLayout, type PageBox } from '../../src/lib/reader/pdf-columns';

// Lines 0.02 of the page's width tall, 0.03 apart.
const line = (n: number, left: number, right: number): PageBox => ({ left, right, top: 0.1 + n * 0.03, bottom: 0.12 + n * 0.03 });
const rows = (n: number, from = 0) => Array.from({ length: n }, (_, i) => i + from);
const LEFT = [0.1, 0.48] as const;
const RIGHT = [0.52, 0.9] as const;
const lefts = (pieces: PageBox[]) => pageLayout(pieces)!.columns.map((c) => c.left);

describe('pageLayout', () => {
  it('has no layout for a page without text', () => {
    expect(pageLayout([])).toBeNull();
  });

  it('finds one column in plain text, also with indents and words apart', () => {
    const words = rows(10).flatMap((n) => [line(n, n % 3 ? 0.1 : 0.13, 0.4), line(n, 0.41, 0.6), line(n, 0.612, 0.9)]);
    expect(lefts(words)).toEqual([0.1]);
  });

  it('finds two columns, each with the room left of it', () => {
    const { columns } = pageLayout(rows(10).flatMap((n) => [line(n, ...LEFT), line(n, ...RIGHT)]))!;
    expect(columns).toHaveLength(2);
    expect(columns[0]).toEqual({ left: 0.1, room: 0.1 });
    expect(columns[1].left).toBe(0.52);
    expect(columns[1].room).toBeCloseTo(0.04);
  });

  it('finds columns whose lines are not level, under a title and an abstract across the page', () => {
    const across = rows(4).map((n) => line(n, 0.1, 0.9));
    const left = rows(10, 5).map((n) => line(n, ...LEFT));
    const right = rows(10, 5).map((n) => line(n + 0.5, n % 4 ? 0.52 : 0.54, 0.9));
    expect(lefts([...across, ...left, ...right])).toEqual([0.1, 0.52]);
  });

  it('finds three columns', () => {
    expect(lefts(rows(8).flatMap((n) => [line(n, 0.1, 0.34), line(n, 0.38, 0.62), line(n, 0.66, 0.9)]))).toEqual([0.1, 0.38, 0.66]);
  });

  it('takes the page numbers of a contents list for no column', () => {
    expect(lefts(rows(10).flatMap((n) => [line(n, 0.1, 0.5), line(n, 0.87, 0.9)]))).toEqual([0.1]);
  });

  it('takes a few lines beside others for no column', () => {
    expect(lefts([...rows(10).map((n) => line(n, 0.1, 0.45)), ...rows(3).map((n) => line(n, 0.55, 0.9))])).toEqual([0.1]);
  });
});

describe('columnAt', () => {
  const layout = pageLayout([line(0, 0.1, 0.9), ...rows(10, 2).flatMap((n) => [line(n, ...LEFT), line(n, ...RIGHT)])])!;
  const at = (box: PageBox) => columnAt(layout, box).left;

  it('gives the column the words are in, wherever they are on their line', () => {
    expect(at(line(3, 0.3, 0.35))).toBe(0.1);
    expect(at(line(3, 0.7, 0.8))).toBe(0.52);
    expect(at(line(3, ...RIGHT))).toBe(0.52);
  });

  it('gives the first column for the right half of a line across the page', () => {
    expect(at(line(0, 0.7, 0.8))).toBe(0.1);
  });
});
