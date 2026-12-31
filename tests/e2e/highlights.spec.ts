import { readFileSync } from 'node:fs';
import { expect, test, type Frame, type Locator, type Page } from '@playwright/test';
import { DEFAULT_SETTINGS as DEFAULTS } from '../helpers/default-settings';

test.use({ storageState: 'tests/e2e/.auth/owner.json' });

const PDF_SEGMENTS = [
  {
    seq: 0,
    label: 'Page 1',
    paragraphs: [
      'She sat on the bank. The bank was steep. She sat on the bank.',
      'The river moved slowly under a pale and ephemeral light. Across the page break',
    ],
  },
  { seq: 1, label: 'Page 2', paragraphs: ['into page two.', 'Ephemeral joys fade quickly.'] },
  { seq: 2, label: 'Page 3', paragraphs: ['Final page.'] },
];

// The sample EPUB's first chapter, as its text preparation reads it (see tests/fixtures/make-fixtures.ts).
const FILLER =
  'the quiet river carried small boats past old stone bridges while patient readers turned pages beneath tall trees and listened to distant bells ring across the valley as evening settled slowly over every field and road'.split(
    ' ',
  );
function epubParagraph(n: number): string {
  const words = [`P${n}`];
  for (let i = 0; words.length < 60; i++) words.push(FILLER[(i + n) % FILLER.length]);
  return words.join(' ');
}
const EPUB_SEGMENTS = [
  { seq: 0, label: 'Chapter One', paragraphs: Array.from({ length: 12 }, (_, i) => epubParagraph(i + 1)) },
];

/** A book with its fixture stored and its text prepared, arranged through the API. */
async function addBook(
  page: Page,
  format: 'pdf' | 'epub',
  fixture = `sample.${format}`,
  segments = format === 'pdf' ? PDF_SEGMENTS : EPUB_SEGMENTS,
): Promise<string> {
  const created = await page.request.post('/api/books', {
    data: { title: 'Sample Book', author: null, format, sizeBytes: 100 },
  });
  const { bookId, signedUploadUrl } = (await created.json()) as {
    bookId: string;
    signedUploadUrl: string;
  };
  const put = await fetch(signedUploadUrl, {
    method: 'PUT',
    headers: { 'content-type': format === 'pdf' ? 'application/pdf' : 'application/epub+zip' },
    body: readFileSync(`tests/fixtures/${fixture}`),
  });
  expect(put.ok).toBe(true);
  const prepared = await page.request.post(`/api/books/${bookId}/segments`, {
    data: { segments, done: true },
  });
  expect(prepared.status()).toBe(204);
  return bookId;
}

const pdfPage = (page: Page, n: number) => page.locator(`.react-pdf__Page[data-page-number="${n}"]`);
const textLayer = (page: Page, n: number) => pdfPage(page, n).locator('.react-pdf__Page__textContent');
const menu = (page: Page) => page.getByRole('toolbar', { name: 'Selection menu' });
const editor = (page: Page) => page.getByRole('dialog', { name: 'Note' });
const panel = (page: Page) => page.getByRole('complementary', { name: 'Thread' });

type TextPoint = { pageNumber: number; text: string; edge: 'start' | 'end' };

/** Selects PDF text-layer text from one point to another, as a user's drag would. */
async function selectPdfText(page: Page, from: TextPoint, to: TextPoint) {
  await page.evaluate(
    ({ from, to }) => {
      function locate({ pageNumber, text, edge }: TextPoint): [Node, number] {
        const layer = document.querySelector(
          `.react-pdf__Page[data-page-number="${pageNumber}"] .react-pdf__Page__textContent`,
        )!;
        const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
        const nodes: Text[] = [];
        while (walker.nextNode()) nodes.push(walker.currentNode as Text);
        const at = nodes.map((n) => n.data).join('').indexOf(text);
        if (at < 0) throw new Error(`"${text}" not on page ${pageNumber}`);
        let offset = edge === 'start' ? at : at + text.length;
        for (const node of nodes) {
          if (offset <= node.data.length && !(edge === 'start' && offset === node.data.length))
            return [node, offset];
          offset -= node.data.length;
        }
        throw new Error('offset past the text layer');
      }
      const range = document.createRange();
      range.setStart(...locate(from));
      range.setEnd(...locate(to));
      document.getSelection()!.removeAllRanges();
      document.getSelection()!.addRange(range);
    },
    { from, to },
  );
}

const selectOnPage = (page: Page, pageNumber: number, text: string) =>
  selectPdfText(page, { pageNumber, text, edge: 'start' }, { pageNumber, text, edge: 'end' });

/** The on-screen box of `text` in a PDF page's text layer. */
const pdfTextBox = (page: Page, pageNumber: number, text: string) =>
  page.evaluate(
    ({ pageNumber, text }) => {
      const layer = document.querySelector(
        `.react-pdf__Page[data-page-number="${pageNumber}"] .react-pdf__Page__textContent`,
      )!;
      const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode as Text;
        const at = node.data.indexOf(text);
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + text.length);
        const r = range.getBoundingClientRect();
        return { x: r.left, y: r.top, width: r.width, height: r.height };
      }
      throw new Error(`"${text}" not on page ${pageNumber}`);
    },
    { pageNumber, text },
  );

type Box = { x: number; y: number; width: number; height: number };

const overlapOf = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

/** Taps the middle of a highlight, as a user would. */
async function tap(page: Page, highlight: Locator) {
  await expect(highlight).toBeVisible();
  const box = (await highlight.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

async function showPdfPage(page: Page, n: number) {
  await page.locator(`[data-slot="${n}"]`).evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await expect(textLayer(page, n)).not.toBeEmpty();
}

async function openPdf(page: Page): Promise<string> {
  const bookId = await addBook(page, 'pdf');
  await page.goto(`/read/${bookId}`);
  await expect(textLayer(page, 1)).toContainText('steep');
  return bookId;
}

/** The book's highlights as the server has them. */
async function savedHighlights(page: Page, bookId: string): Promise<{ id: string; note: string | null; color: string }[]> {
  const res = await page.request.get(`/api/highlights?bookId=${bookId}`);
  return ((await res.json()) as { highlights: { id: string; note: string | null; color: string }[] }).highlights;
}

const noteMarks = (page: Page, n: number) => pdfPage(page, n).locator('[data-note-mark]');
/** A PDF page's Thread markers: beside its lines, in its slot rather than on the page, as they can stand beside it. */
const pdfMarkers = (page: Page, n: number) => page.locator(`[data-slot="${n}"] [data-thread-marker]`);

test.beforeEach(async ({ page }) => {
  const { books } = (await (await page.request.get('/api/books')).json()) as {
    books: { id: string }[];
  };
  for (const b of books) await page.request.delete(`/api/books/${b.id}`);
});

test('a green note on a PDF page keeps its note and its words at any zoom', async ({ page }) => {
  await openPdf(page);
  await showPdfPage(page, 3);
  await selectOnPage(page, 3, 'Final page.');
  const created = page.waitForResponse(
    (r) => r.url().endsWith('/api/highlights') && r.request().method() === 'POST',
  );
  await menu(page).getByRole('button', { name: 'Highlight green' }).click();
  expect((await created).status()).toBe(201);

  const note = pdfPage(page, 3).locator('[data-highlight-kind="note"]');
  await expect(note).toHaveCount(1);
  await tap(page, note);
  await editor(page).getByLabel('Note text').fill('ok');
  await editor(page).getByRole('button', { name: 'Save' }).click();
  await expect(editor(page)).toHaveCount(0);

  await page.reload();
  await showPdfPage(page, 3);
  await expect(note).toHaveCount(1);
  await expect(note).toHaveAttribute('data-highlight-color', 'green');
  await tap(page, note);
  await expect(editor(page).getByLabel('Note text')).toHaveValue('ok');
  await expect(editor(page).getByRole('button', { name: 'Green' })).toHaveAttribute('aria-pressed', 'true');
  await editor(page).getByRole('button', { name: 'Close' }).click();

  const before = (await note.boundingBox())!;
  // Three steps up from the fitted page are at least 1.4 times its size, whatever the window's width.
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Zoom in' }).click();
  await showPdfPage(page, 3);
  await expect.poll(async () => (await note.boundingBox())?.width ?? 0).toBeGreaterThan(before.width * 1.3);
  await expect
    .poll(async () => {
      const span = await pdfTextBox(page, 3, 'Final page.');
      const box = await note.boundingBox();
      return box ? overlapOf(span, box) / (span.width * span.height) : 0;
    })
    .toBeGreaterThan(0.8);
});

test('the note editor changes the colour and deletes the highlight', async ({ page }) => {
  const bookId = await openPdf(page);
  await selectOnPage(page, 1, 'The bank was steep.');
  await menu(page).getByRole('button', { name: 'Highlight yellow' }).click();
  const note = pdfPage(page, 1).locator('[data-highlight-kind="note"]');
  await expect(note).toHaveCount(1);

  await tap(page, note);
  await editor(page).getByRole('button', { name: 'Pink' }).click();
  await editor(page).getByRole('button', { name: 'Save' }).click();
  await expect(note).toHaveAttribute('data-highlight-color', 'pink');

  await tap(page, note);
  await editor(page).getByRole('button', { name: 'Delete' }).click();
  await expect(note).toHaveCount(0);
  // Undo is offered first; the server is told once its time is up.
  await expect(page.getByRole('status').filter({ hasText: 'Highlight deleted' })).toBeVisible();
  await expect.poll(() => savedHighlights(page, bookId), { timeout: 10_000 }).toEqual([]);
});

test('a thread on a selection across a page break is underlined and marked on its start page only', async ({
  page,
}) => {
  await openPdf(page);
  await expect(textLayer(page, 2)).toContainText('into page two.');
  await selectPdfText(
    page,
    { pageNumber: 1, text: 'Across', edge: 'start' },
    { pageNumber: 2, text: 'two.', edge: 'end' },
  );
  await menu(page).getByRole('group', { name: 'Actions' }).getByRole('button', { name: 'Explain' }).click();
  await expect(panel(page).getByRole('article').first()).toContainText('MOCK ANSWER');

  const marks = page.locator('[data-highlight-kind="thread"]');
  await expect(marks).not.toHaveCount(0);
  await expect(pdfPage(page, 2).locator('[data-highlight-kind]')).toHaveCount(0);
  const pageBox = (await pdfPage(page, 1).boundingBox())!;
  for (const mark of await marks.all()) {
    const box = (await mark.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(pageBox.y);
    expect(box.y + box.height).toBeLessThanOrEqual(pageBox.y + pageBox.height);
  }

  // One marker, in the margin beside the line the thread starts on.
  await expect(pdfMarkers(page, 1)).toHaveCount(1);
  await expect(pdfMarkers(page, 2)).toHaveCount(0);
  await expect(pdfMarkers(page, 1)).toHaveAttribute('data-thread-count', '1');
  const marker = (await pdfMarkers(page, 1).boundingBox())!;
  const firstLine = await pdfTextBox(page, 1, 'Across');
  expect(marker.y + marker.height / 2).toBeGreaterThan(firstLine.y);
  expect(marker.y + marker.height / 2).toBeLessThan(firstLine.y + firstLine.height);
  expect(marker.x + marker.width).toBeLessThanOrEqual(firstLine.x + 1);
});

test('tapping a thread highlight reopens its thread with the saved answers', async ({ page }) => {
  await openPdf(page);
  await expect(textLayer(page, 2)).toContainText('Ephemeral');
  await selectOnPage(page, 2, 'Ephemeral');
  await menu(page).getByRole('group', { name: 'Actions' }).getByRole('button', { name: 'Define' }).click();
  await expect(panel(page).getByRole('article').first()).toContainText('MOCK ANSWER');

  await page.reload();
  await showPdfPage(page, 2);
  await expect(panel(page)).toHaveCount(0);
  await tap(page, pdfPage(page, 2).locator('[data-highlight-kind="thread"]'));
  await expect(panel(page).getByRole('article')).toHaveCount(1);
  await expect(panel(page).getByRole('article').first()).toContainText('MOCK ANSWER');
});

test("tapping a thread's marker in the margin reopens its thread with the saved answers", async ({ page }) => {
  await openPdf(page);
  await defineEphemeral(page);

  await page.reload();
  await showPdfPage(page, 2);
  await expect(panel(page)).toHaveCount(0);
  await tap(page, pdfMarkers(page, 2));
  await expect(panel(page).getByRole('article')).toHaveCount(1);
  await expect(panel(page).getByRole('article').first()).toContainText('MOCK ANSWER');
});

test("the open thread's words have a wash while its panel is open", async ({ page }) => {
  await openPdf(page);
  // A new thread gets it once it is saved.
  await defineEphemeral(page);
  const washed = pdfPage(page, 2).locator('[data-thread-open]');
  await expect(washed).not.toHaveCount(0);

  await panel(page).getByRole('button', { name: 'Close' }).click();
  await expect(washed).toHaveCount(0);
  // Without the panel the pages are wider, and the reader shows the first one again.
  await showPdfPage(page, 2);
  await tap(page, pdfMarkers(page, 2));
  await expect(panel(page).getByRole('article').first()).toContainText('MOCK ANSWER');
  await expect(washed).not.toHaveCount(0);
});

test('with white margins cropped, a thread is marked only where the margin beside its text is wide enough', async ({
  page,
}, testInfo) => {
  const bookId = await addBook(page, 'pdf');
  await page.addInitScript(() => localStorage.setItem('hmr.cropPdfMargins', 'true'));
  await page.goto(`/read/${bookId}`);
  // Cropped: the slot shows only part of the page.
  await expect
    .poll(() =>
      page
        .locator('[data-slot="2"]')
        .evaluate((slot) => slot.getBoundingClientRect().width / slot.querySelector('.react-pdf__Page')!.getBoundingClientRect().width),
    )
    .toBeLessThan(0.9);
  await defineEphemeral(page);
  await panel(page).getByRole('button', { name: 'Close' }).click();
  await expect(pdfPage(page, 2).locator('[data-highlight-kind="thread"]')).not.toHaveCount(0);

  // The crop leaves this sample a margin of about 26px beside its text on the desktop project's
  // 1280px window, and about 8px on the phone's 375px: a marker needs 19.
  if (testInfo.project.name === 'phone') {
    await expect(pdfMarkers(page, 2)).toHaveCount(0);
    await tap(page, pdfPage(page, 2).locator('[data-highlight-kind="thread"]'));
    await expect(panel(page).getByRole('article').first()).toContainText('MOCK ANSWER');
  } else {
    await expect(pdfMarkers(page, 2)).toHaveCount(1);
  }
});

test('in a PDF with two columns, a thread in the right column is marked between the columns', async ({ page }) => {
  const paragraphs = Array.from({ length: 12 }, (_, i) => `Right line ${i + 1} has the old bridge in it.`);
  const bookId = await addBook(page, 'pdf', 'columns.pdf', [{ seq: 0, label: 'Page 1', paragraphs }]);
  await page.goto(`/read/${bookId}`);
  await expect(textLayer(page, 1)).toContainText('Right line 12');
  for (const text of ['Left line 5', 'Right line 5', 'across both']) {
    // Closing the panel widens the page on a desktop, which draws its text again: until then a
    // selection can be lost, or its words not be there.
    await expect(async () => {
      await selectOnPage(page, 1, text);
      await expect(menu(page)).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 10_000 });
    await menu(page).getByRole('group', { name: 'Actions' }).getByRole('button', { name: 'Define' }).click();
    await expect(panel(page).getByRole('article').first()).toContainText('MOCK ANSWER');
    await panel(page).getByRole('button', { name: 'Close' }).click();
    await expect(panel(page)).toHaveCount(0);
  }
  await expect(pdfMarkers(page, 1)).toHaveCount(3);

  /** Expects one marker level with `text`, ending where it starts, once the page has its text again. */
  const expectMarkerBeside = (text: string) =>
    expect(async () => {
      const words = await pdfTextBox(page, 1, text);
      const boxes = await pdfMarkers(page, 1).evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON() as Box));
      const middle = (b: Box) => b.y + b.height / 2;
      expect(boxes.filter((b) => Math.abs(b.x + b.width - words.x) < 2 && Math.abs(middle(b) - middle(words)) < 3)).toHaveLength(1);
    }).toPass({ timeout: 10_000 });
  await expectMarkerBeside('Left line 5');
  await expectMarkerBeside('Right line 5');
  // The title runs across both columns, so its marker is in the page's margin.
  await expectMarkerBeside('A page');

  const words = await pdfTextBox(page, 1, 'Right line 5');
  await page.mouse.click(words.x - 8, words.y + words.height / 2);
  await expect(panel(page).getByRole('article').first()).toContainText('MOCK ANSWER');
  const open = pdfPage(page, 1).locator('[data-thread-open]');
  await expect(open).toHaveCount(1);
  await expect(async () => {
    const box = (await open.boundingBox())!;
    expect(overlapOf(await pdfTextBox(page, 1, 'Right line 5'), box)).toBeGreaterThan(0);
  }).toPass({ timeout: 10_000 });
});

test('in Dark, thread markers are dark on a PDF page that keeps its white paper', async ({ page }) => {
  await page.request.put('/api/settings', { data: { ...DEFAULTS, theme: 'dark' } });
  try {
    await openPdf(page);
    await defineEphemeral(page);
    await expect(pdfMarkers(page, 2)).toHaveCSS('color', 'rgb(157, 180, 211)');
    await page.evaluate(() => localStorage.setItem('hmr.keepPdfColours', 'true'));
    await page.reload();
    await showPdfPage(page, 2);
    await expect(pdfMarkers(page, 2)).toHaveCSS('color', 'rgb(61, 90, 128)');
  } finally {
    await page.request.put('/api/settings', { data: DEFAULTS });
  }
});

/** The frame foliate renders the current chapter into. */
async function chapterFrame(page: Page): Promise<Frame> {
  const find = () => page.frames().find((f) => f !== page.mainFrame() && f.url() !== 'about:blank') ?? null;
  await expect.poll(find).not.toBeNull();
  return find()!;
}

/** The on-screen box of `word` in the chapter paragraph starting with `marker`. */
async function epubWordBox(page: Page, frame: Frame, marker: string, word: string): Promise<Box> {
  await expect(frame.locator('p', { hasText: marker })).not.toHaveCount(0);
  const inFrame = await frame.evaluate(
    ({ marker, word }) => {
      const p = [...document.querySelectorAll('p')].find((el) => el.textContent?.startsWith(`${marker} `))!;
      const node = p.firstChild as Text;
      const at = node.data.indexOf(word);
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + word.length);
      const r = range.getBoundingClientRect();
      document.getSelection()!.removeAllRanges();
      return { x: r.left, y: r.top, width: r.width, height: r.height };
    },
    { marker, word },
  );
  const frameBox = (await (await frame.frameElement()).boundingBox())!;
  return { ...inFrame, x: inFrame.x + frameBox.x, y: inFrame.y + frameBox.y };
}

/**
 * The right edge of the part of the chapter that is on screen. The chapter's iframe is as wide as
 * all its pages, and the elements around it clip it to the current page, so the next page can
 * sit inside the window and still be hidden.
 */
async function epubVisibleRight(frame: Frame): Promise<number> {
  return frame.evaluate(() => {
    let right = window.top!.innerWidth;
    for (let el = window.frameElement?.parentElement; el; el = el.parentElement) {
      if (getComputedStyle(el).overflowX !== 'visible') right = Math.min(right, el.getBoundingClientRect().right);
    }
    return right;
  });
}

/** The on-screen box of `word`, turning pages until it is on screen (a narrow screen paginates sooner). */
async function epubWordOnScreen(page: Page, frame: Frame, marker: string, word: string): Promise<Box> {
  const right = await epubVisibleRight(frame);
  let box = await epubWordBox(page, frame, marker, word);
  for (let turns = 0; box.x + box.width > right && turns < 10; turns++) {
    const before = box.x;
    // foliate ignores a page turn asked for within 100 ms of the last one, so a click the reader
    // dropped is clicked again. The 300 ms between tries is long enough that an accepted turn
    // has always moved the text, so this never turns two pages.
    await expect
      .poll(
        async () => {
          const x = (await epubWordBox(page, frame, marker, word)).x;
          if (x === before) await page.getByRole('button', { name: 'Next page' }).click();
          return x;
        },
        { intervals: [300] },
      )
      .not.toBe(before);
    box = await epubWordBox(page, frame, marker, word);
  }
  return box;
}

/**
 * The centre of `word` once the chapter has stopped moving. Opening or closing the thread panel
 * on desktop resizes the book beside it, and the chapter re-lays out.
 */
async function settledWordCentre(page: Page, frame: Frame, marker: string, word: string) {
  let last = '';
  await expect
    .poll(
      async () => {
        const now = JSON.stringify(await epubWordBox(page, frame, marker, word));
        const same = now === last;
        last = now;
        return same;
      },
      { intervals: [250] },
    )
    .toBe(true);
  return centre(await epubWordOnScreen(page, frame, marker, word));
}

const centre = (box: Box) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });

/**
 * The Thread markers beside the chapter's lines, whether their layer has been drawn, and how many
 * washes there are. foliate draws in a closed shadow root, so they are reached through its view.
 */
async function epubMarks(page: Page): Promise<{ drawn: boolean; markers: { count: number; box: Box }[]; washes: number }> {
  return page.evaluate(() => {
    type Shown = { overlayer?: { element: SVGSVGElement } };
    const view = document.querySelector('foliate-view') as (Element & { renderer: { getContents(): Shown[] } }) | null;
    const overlay = view?.renderer.getContents()[0]?.overlayer?.element;
    const layer = overlay?.querySelector('[data-thread-markers]');
    return {
      drawn: Boolean(layer),
      markers: [...(layer?.querySelectorAll('[data-thread-marker]') ?? [])].map((m) => {
        const r = m.getBoundingClientRect();
        return {
          count: Number(m.getAttribute('data-thread-count')),
          box: { x: r.left, y: r.top, width: r.width, height: r.height },
        };
      }),
      washes: overlay?.querySelectorAll('[data-thread-open]').length ?? 0,
    };
  });
}

/** The one marker's centre once the chapter has stopped moving (opening the panel re-lays it out on desktop). */
async function settledMarkerCentre(page: Page) {
  let last = '';
  await expect
    .poll(
      async () => {
        const { markers } = await epubMarks(page);
        const now = JSON.stringify(markers);
        const same = now === last && markers.length === 1;
        last = now;
        return same;
      },
      { intervals: [250] },
    )
    .toBe(true);
  return centre((await epubMarks(page)).markers[0].box);
}

async function selectInParagraph(frame: Frame, marker: string, word: string) {
  await frame.evaluate(
    ({ marker, word }) => {
      const p = [...document.querySelectorAll('p')].find((el) => el.textContent?.startsWith(`${marker} `))!;
      const node = p.firstChild as Text;
      const at = node.data.indexOf(word);
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + word.length);
      document.getSelection()!.removeAllRanges();
      document.getSelection()!.addRange(range);
    },
    { marker, word },
  );
}

test('an EPUB note persists after a reload', async ({ page }) => {
  const bookId = await addBook(page, 'epub');
  await page.goto(`/read/${bookId}`);
  const frame = await chapterFrame(page);
  await expect(frame.locator('p', { hasText: 'P6' })).not.toHaveCount(0);
  await selectInParagraph(frame, 'P6', 'bridges');
  const created = page.waitForResponse(
    (r) => r.url().endsWith('/api/highlights') && r.request().method() === 'POST',
  );
  await menu(page).getByRole('button', { name: 'Highlight blue' }).click();
  expect((await created).status()).toBe(201);

  await page.reload();
  const reloaded = await chapterFrame(page);
  await expect
    .poll(async () => {
      const { x, y } = centre(await epubWordOnScreen(page, reloaded, 'P6', 'bridges'));
      await page.mouse.click(x, y);
      return editor(page).count();
    })
    .toBe(1);
  await expect(editor(page).getByRole('button', { name: 'Blue' })).toHaveAttribute('aria-pressed', 'true');
});

/** Highlights `word` in paragraph `marker` with a colour from the selection menu. */
async function epubNote(page: Page, frame: Frame, marker: string, word: string, color: string) {
  await selectInParagraph(frame, marker, word);
  const created = page.waitForResponse(
    (r) => r.url().endsWith('/api/highlights') && r.request().method() === 'POST',
  );
  await menu(page).getByRole('button', { name: `Highlight ${color}` }).click();
  expect((await created).status()).toBe(201);
}

async function openEpub(page: Page): Promise<Frame> {
  const bookId = await addBook(page, 'epub');
  await page.goto(`/read/${bookId}`);
  const frame = await chapterFrame(page);
  await expect(frame.locator('p', { hasText: 'P6' })).not.toHaveCount(0);
  return frame;
}

test('dragging a selection onto an EPUB highlight opens the menu, not the note editor', async ({ page }) => {
  const frame = await openEpub(page);
  await epubNote(page, frame, 'P6', 'bridges', 'blue');
  await expect(menu(page)).toHaveCount(0);

  const from = await epubWordOnScreen(page, frame, 'P6', 'stone');
  const to = centre(await epubWordOnScreen(page, frame, 'P6', 'bridges'));
  await page.mouse.move(from.x + 1, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();

  await expect(menu(page)).toBeVisible();
  await expect(editor(page)).toHaveCount(0);
});

test('a note and a thread on the same EPUB words are both reachable', async ({ page }) => {
  const frame = await openEpub(page);
  await epubNote(page, frame, 'P6', 'bridges', 'pink');
  await selectInParagraph(frame, 'P6', 'bridges');
  await menu(page).getByRole('group', { name: 'Actions' }).getByRole('button', { name: 'Define' }).click();
  await expect(panel(page).getByRole('article').first()).toContainText('MOCK ANSWER');
  await panel(page).getByRole('button', { name: 'Close' }).click();
  await expect(panel(page)).toHaveCount(0);

  // A tap opens the most recent (the thread); tapping again reaches the next (the note).
  const word = await settledWordCentre(page, frame, 'P6', 'bridges');
  await page.mouse.click(word.x, word.y);
  await expect(panel(page).getByRole('article').first()).toContainText('MOCK ANSWER');
  await panel(page).getByRole('button', { name: 'Close' }).click();
  const again = await settledWordCentre(page, frame, 'P6', 'bridges');
  await page.mouse.click(again.x, again.y);
  await expect(editor(page).getByRole('button', { name: 'Pink' })).toHaveAttribute('aria-pressed', 'true');
});

/** Starts a thread with `action` on `word` in paragraph `marker`, waits for its answer, and closes it. */
async function epubThread(page: Page, frame: Frame, marker: string, word: string, action: string) {
  await selectInParagraph(frame, marker, word);
  await menu(page).getByRole('group', { name: 'Actions' }).getByRole('button', { name: action }).click();
  await expect(panel(page).getByRole('article').first()).toContainText('MOCK ANSWER');
  await panel(page).getByRole('button', { name: 'Close' }).click();
  await expect(panel(page)).toHaveCount(0);
}

test('two threads on one EPUB line share a marker with their count, and its taps open each in turn', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name === 'phone', "a phone's margin is too narrow for markers at the default line width");
  const frame = await openEpub(page);
  await epubWordOnScreen(page, frame, 'P6', 'stone');
  // "stone bridges" is on P6's first line.
  await epubThread(page, frame, 'P6', 'stone', 'Define');
  await epubThread(page, frame, 'P6', 'bridges', 'Explain');
  await expect.poll(async () => (await epubMarks(page)).markers.map((m) => m.count)).toEqual([2]);

  // Beside the line, left of its first word. The line is measured second: closing the panel moves it.
  const { x, y } = await settledMarkerCentre(page);
  const line = await epubWordBox(page, frame, 'P6', 'P6');
  expect(y).toBeGreaterThan(line.y);
  expect(y).toBeLessThan(line.y + line.height);
  expect(x).toBeLessThan(line.x);

  // The most recent first, with its words washed while it is open; the next tap opens the other.
  await page.mouse.click(x, y);
  await expect(panel(page)).toContainText('“bridges”');
  await expect.poll(async () => (await epubMarks(page)).washes).toBe(1);
  await panel(page).getByRole('button', { name: 'Close' }).click();
  await expect.poll(async () => (await epubMarks(page)).washes).toBe(0);
  const again = await settledMarkerCentre(page);
  await page.mouse.click(again.x, again.y);
  await expect(panel(page)).toContainText('“stone”');

  // Deleting one leaves the line's marker with the other.
  await panel(page).getByRole('button', { name: 'Delete thread' }).click();
  await panel(page).getByRole('button', { name: 'Yes, delete' }).click();
  await expect(panel(page)).toHaveCount(0);
  await expect.poll(async () => (await epubMarks(page)).markers.map((m) => m.count)).toEqual([1]);
});

test('on a phone with the wide line width, a thread has no marker and its underline still opens it', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'the phone project has the phone size');
  await page.addInitScript(() => localStorage.setItem('hmr.lineWidth', 'wide'));
  const frame = await openEpub(page);
  await epubThread(page, frame, 'P1', 'quiet', 'Define');

  await expect.poll(() => epubMarks(page)).toMatchObject({ drawn: true, markers: [] });
  const word = await settledWordCentre(page, frame, 'P1', 'quiet');
  await page.mouse.click(word.x, word.y);
  await expect(panel(page).getByRole('article').first()).toContainText('MOCK ANSWER');
});

/** A tablet held sideways (an 11-inch iPad), used with a finger: the text in two columns. */
test.describe('on a tablet', () => {
  test.use({ viewport: { width: 1194, height: 834 }, hasTouch: true });
  test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop', 'the desktop project runs the tablet tests'));

  test('a tap on a marker in the left margin opens its thread and does not turn back a page', async ({ page }) => {
    const frame = await openEpub(page);
    // Past the first page, so there is a page to turn back to.
    await epubWordOnScreen(page, frame, 'P10', 'P10');
    const book = (await page.locator('foliate-view').boundingBox())!;
    const frameBox = (await (await frame.frameElement()).boundingBox())!;
    // A paragraph that starts on this page's left column, and its second word.
    const [marker, word] = await frame.evaluate(
      ({ left, right, top, bottom }) => {
        for (const p of document.querySelectorAll('p')) {
          const range = document.createRange();
          range.selectNodeContents(p.firstChild!);
          const r = range.getClientRects()[0];
          if (r && r.left > left && r.right < right && r.top > top && r.bottom < bottom) return p.textContent!.split(' ');
        }
        throw new Error('no paragraph starts in the left column');
      },
      {
        left: book.x - frameBox.x,
        right: book.x + book.width / 2 - frameBox.x,
        top: book.y - frameBox.y,
        bottom: book.y + book.height - frameBox.y,
      },
    );
    expect(marker).not.toBe('P1');
    await epubThread(page, frame, marker, word, 'Define');

    const at = await settledMarkerCentre(page);
    // In the left third, where a tap would otherwise turn back a page.
    expect(at.x).toBeLessThan(book.x + book.width / 3);
    const before = await epubWordBox(page, frame, marker, word);
    await page.touchscreen.tap(at.x, at.y);
    await expect(panel(page)).toContainText(`“${word}”`);

    // Closing the panel lays the book out as before: on the same page, so the words are where they were.
    await panel(page).getByRole('button', { name: 'Close' }).click();
    let last = '';
    await expect
      .poll(
        async () => {
          const now = JSON.stringify(await epubWordBox(page, frame, marker, word));
          const same = now === last;
          last = now;
          return same;
        },
        { intervals: [250] },
      )
      .toBe(true);
    const after = await epubWordBox(page, frame, marker, word);
    expect(Math.abs(after.x - before.x)).toBeLessThan(2);
  });
});

/** Opens a Define thread on "Ephemeral" (page 2) and returns its id once answered. */
async function defineEphemeral(page: Page): Promise<string> {
  await expect(textLayer(page, 2)).toContainText('Ephemeral');
  await selectOnPage(page, 2, 'Ephemeral');
  const created = page.waitForResponse(
    (r) => r.url().endsWith('/api/threads') && r.request().method() === 'POST',
  );
  await menu(page).getByRole('group', { name: 'Actions' }).getByRole('button', { name: 'Define' }).click();
  const { threadId } = (await (await created).json()) as { threadId: string };
  await expect(panel(page).getByRole('article').first()).toContainText('MOCK ANSWER');
  return threadId;
}

test('deleting a thread from its panel removes its highlight, its marker and the thread', async ({ page }) => {
  await openPdf(page);
  const threadId = await defineEphemeral(page);
  const marks = pdfPage(page, 2).locator('[data-highlight-kind="thread"]');
  await expect(marks).not.toHaveCount(0);
  await expect(pdfMarkers(page, 2)).toHaveCount(1);

  await panel(page).getByRole('button', { name: 'Delete thread' }).click();
  await expect(panel(page).getByText('Delete this conversation?')).toBeVisible();
  await panel(page).getByRole('button', { name: 'Yes, delete' }).click();

  await expect(panel(page)).toHaveCount(0);
  await expect(marks).toHaveCount(0);
  await expect(pdfMarkers(page, 2)).toHaveCount(0);
  expect((await page.request.get(`/api/threads/${threadId}`)).status()).toBe(404);
});

test('a thread reopened by tapping its highlight can be deleted', async ({ page }) => {
  await openPdf(page);
  const threadId = await defineEphemeral(page);
  await page.reload();
  await showPdfPage(page, 2);
  const mark = pdfPage(page, 2).locator('[data-highlight-kind="thread"]');
  await tap(page, mark);
  await expect(panel(page).getByRole('article').first()).toContainText('MOCK ANSWER');

  await panel(page).getByRole('button', { name: 'Delete thread' }).click();
  await panel(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(panel(page).getByRole('article')).toHaveCount(1);
  await panel(page).getByRole('button', { name: 'Delete thread' }).click();
  await panel(page).getByRole('button', { name: 'Yes, delete' }).click();
  await expect(panel(page)).toHaveCount(0);
  await expect(mark).toHaveCount(0);
  expect((await page.request.get(`/api/threads/${threadId}`)).status()).toBe(404);
});

test('a failed thread delete says so and keeps the thread', async ({ page }) => {
  await openPdf(page);
  await defineEphemeral(page);
  await page.route('**/api/highlights/*', (route) =>
    route.request().method() === 'DELETE'
      ? route.fulfill({ status: 500, body: 'Internal Server Error' })
      : route.continue(),
  );
  await panel(page).getByRole('button', { name: 'Delete thread' }).click();
  await panel(page).getByRole('button', { name: 'Yes, delete' }).click();
  await expect(panel(page).getByText('Could not delete this thread.')).toBeVisible();
  await expect(pdfPage(page, 2).locator('[data-highlight-kind="thread"]')).not.toHaveCount(0);
});

test('Note in the menu highlights in the last colour used and opens the editor with the cursor in it', async ({
  page,
}, testInfo) => {
  const bookId = await openPdf(page);
  // Green becomes the last colour used.
  await selectOnPage(page, 1, 'The bank was steep.');
  await menu(page).getByRole('button', { name: 'Highlight green' }).click();
  await expect(pdfPage(page, 1).locator('[data-highlight-kind="note"]')).toHaveCount(1);

  await selectOnPage(page, 1, 'The river moved slowly');
  await menu(page).getByRole('button', { name: 'Add note' }).click();
  await expect(editor(page)).toBeVisible();
  await expect(editor(page).getByLabel('Note text')).toBeFocused();
  const notes = pdfPage(page, 1).locator('[data-highlight-kind="note"]');
  await expect(notes).toHaveCount(2);
  await expect(notes.nth(1)).toHaveAttribute('data-highlight-color', 'green');

  const card = (await editor(page).boundingBox())!;
  const highlight = (await notes.nth(1).boundingBox())!;
  if (testInfo.project.name === 'phone') {
    // A sheet along the bottom of the screen.
    expect(card.y + card.height).toBeGreaterThan(page.viewportSize()!.height - 2);
  } else {
    // A card hanging from the highlight.
    expect(card.y).toBeGreaterThan(highlight.y + highlight.height);
    expect(card.y).toBeLessThan(highlight.y + highlight.height + 40);
  }

  // Enter starts a new line; Ctrl+Enter saves.
  await page.keyboard.type('one');
  await page.keyboard.press('Enter');
  await page.keyboard.type('two');
  await expect(editor(page).getByLabel('Note text')).toHaveValue('one\ntwo');
  await page.keyboard.press('Control+Enter');
  await expect(editor(page)).toHaveCount(0);
  await expect(noteMarks(page, 1)).toHaveCount(1);
  await expect.poll(async () => (await savedHighlights(page, bookId)).map((h) => h.note)).toContain('one\ntwo');
});

test('Undo brings a deleted note back with the same id', async ({ page }) => {
  const bookId = await openPdf(page);
  await selectOnPage(page, 1, 'The bank was steep.');
  await menu(page).getByRole('button', { name: 'Highlight yellow' }).click();
  const note = pdfPage(page, 1).locator('[data-highlight-kind="note"]');
  await expect(note).toHaveCount(1);
  const id = await note.getAttribute('data-highlight-id');

  await tap(page, note);
  await editor(page).getByRole('button', { name: 'Delete' }).click();
  await expect(note).toHaveCount(0);
  await page.getByRole('status').getByRole('button', { name: 'Undo' }).click();
  await expect(note).toHaveCount(1);
  await expect(note).toHaveAttribute('data-highlight-id', id!);
  // Past the time Undo is offered, the server still has it.
  await page.waitForTimeout(6000);
  expect((await savedHighlights(page, bookId)).map((h) => h.id)).toEqual([id]);
});

test('unsaved note text is kept as a draft and comes back when the highlight is reopened', async ({ page }) => {
  const bookId = await openPdf(page);
  await selectOnPage(page, 1, 'The bank was steep.');
  await menu(page).getByRole('button', { name: 'Highlight yellow' }).click();
  const note = pdfPage(page, 1).locator('[data-highlight-kind="note"]');

  await tap(page, note);
  await editor(page).getByLabel('Note text').fill('half a thought');
  await page.keyboard.press('Escape');
  await expect(editor(page)).toHaveCount(0);
  expect((await savedHighlights(page, bookId))[0].note).toBeNull();

  // Kept in this browser, across a reload.
  await page.reload();
  await expect(textLayer(page, 1)).toContainText('steep');
  await tap(page, note);
  await expect(editor(page)).toContainText('unsaved draft');
  await expect(editor(page).getByLabel('Note text')).toHaveValue('half a thought');
  await editor(page).getByRole('button', { name: 'Save' }).click();
  await expect(editor(page)).toHaveCount(0);

  await tap(page, note);
  await expect(editor(page)).not.toContainText('unsaved draft');
  await expect(editor(page).getByLabel('Note text')).toHaveValue('half a thought');
});

test('a note that fails to save says so and keeps its text', async ({ page }) => {
  await openPdf(page);
  await selectOnPage(page, 1, 'The bank was steep.');
  await menu(page).getByRole('button', { name: 'Highlight yellow' }).click();
  const note = pdfPage(page, 1).locator('[data-highlight-kind="note"]');
  await page.route('**/api/highlights/*', (route) =>
    route.request().method() === 'PATCH' ? route.abort() : route.continue(),
  );

  await tap(page, note);
  await editor(page).getByLabel('Note text').fill('keep me');
  await editor(page).getByRole('button', { name: 'Save' }).click();
  await expect(editor(page).getByRole('alert')).toContainText('Could not save');
  await expect(editor(page).getByLabel('Note text')).toHaveValue('keep me');
});

test('hovering a highlight says a note can be added, until the first note is saved', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'A touch screen has no hover.');
  await openPdf(page);
  await selectOnPage(page, 1, 'The bank was steep.');
  await menu(page).getByRole('button', { name: 'Highlight yellow' }).click();
  const note = pdfPage(page, 1).locator('[data-highlight-kind="note"]');
  await expect(note).toHaveCount(1);
  const hint = page.getByText('Add a note', { exact: true });

  const box = (await note.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(hint).toBeVisible();
  await page.mouse.move(box.x + box.width / 2, box.y - 200);
  await expect(hint).toHaveCount(0);

  await tap(page, note);
  await editor(page).getByLabel('Note text').fill('learned');
  await editor(page).getByRole('button', { name: 'Save' }).click();
  await expect(editor(page)).toHaveCount(0);

  await page.mouse.move(box.x + box.width / 2, box.y - 200);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(800);
  await expect(hint).toHaveCount(0);
});
