import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

test.use({ storageState: 'tests/e2e/.auth/owner.json' });

// The contents books (tests/fixtures/make-fixtures.ts): the PDF's bookmarks are Chapter 1 (pages 1–2),
// Chapter 2 (3–4) and Chapter 3 (5–6); the EPUB's chapters are its spine items ch1–ch3.
const PDF_SEGMENTS = Array.from({ length: 6 }, (_, i) => ({
  seq: i,
  label: `Page ${i + 1}`,
  paragraphs: [
    `Chapter ${[1, 1, 2, 2, 3, 3][i]}, page ${i + 1}.`,
    `Words on page ${i + 1} of the contents book.`,
  ],
}));
const EPUB_SEGMENTS = [1, 2, 3].map((n) => ({
  seq: n - 1,
  label: `Chapter ${n}`,
  paragraphs: [`C${n} text`],
}));

async function addBook(page: Page, format: 'pdf' | 'epub'): Promise<string> {
  const created = await page.request.post('/api/books', {
    data: { title: 'Contents Book', author: null, format, sizeBytes: 100 },
  });
  const { bookId, signedUploadUrl } = (await created.json()) as { bookId: string; signedUploadUrl: string };
  const put = await fetch(signedUploadUrl, {
    method: 'PUT',
    headers: { 'content-type': format === 'pdf' ? 'application/pdf' : 'application/epub+zip' },
    body: readFileSync(`tests/fixtures/contents.${format}`),
  });
  expect(put.ok).toBe(true);
  const segments = await page.request.post(`/api/books/${bookId}/segments`, {
    data: { segments: format === 'pdf' ? PDF_SEGMENTS : EPUB_SEGMENTS, done: true },
  });
  expect(segments.status()).toBe(204);
  return bookId;
}

const pdfSelection = (bookId: string, page: number, text: string) => ({
  bookId,
  segmentSeq: page - 1,
  text,
  prefix: '',
  anchor: { format: 'pdf', page, rects: [{ x: 0.115, y: 0.075, w: 0.3, h: 0.025 }] },
});

async function addNote(page: Page, bookId: string, selection: object, color: string, note?: string) {
  const res = await page.request.post('/api/highlights', { data: { bookId, selection, color } });
  expect(res.status()).toBe(201);
  const { id } = (await res.json()) as { id: string };
  if (note) expect((await page.request.patch(`/api/highlights/${id}`, { data: { note } })).ok()).toBe(true);
}

/** A PDF with a note on page 1, a plain highlight on page 3 and a Define thread on page 5. */
async function pdfWithHighlights(page: Page): Promise<string> {
  const bookId = await addBook(page, 'pdf');
  await addNote(page, bookId, pdfSelection(bookId, 1, 'Chapter 1, page 1.'), 'yellow', 'Where it starts.');
  await addNote(page, bookId, pdfSelection(bookId, 3, 'Chapter 2, page 3.'), 'green');
  const thread = await page.request.post('/api/threads', {
    data: {
      bookId,
      action: 'define',
      selection: pdfSelection(bookId, 5, 'Chapter 3, page 5.'),
      scope: 'page',
    },
  });
  expect(thread.status()).toBe(201);
  return bookId;
}

const panel = (page: Page) => page.getByRole('complementary', { name: 'In this book' });
const threadPanel = (page: Page) => page.getByRole('complementary', { name: 'Thread', exact: true });
const bookmark = (page: Page) => page.getByRole('button', { name: 'Highlights and threads' });
const rows = (page: Page) => panel(page).getByRole('listitem');

test('the bookmark opens the highlights grouped by chapter, with All / Notes / Threads tabs', async ({
  page,
}) => {
  const bookId = await pdfWithHighlights(page);
  await page.goto(`/read/${bookId}`);
  await expect(page.getByLabel('Page number')).toHaveValue('1');

  await expect(bookmark(page)).toHaveAttribute('aria-pressed', 'false');
  await bookmark(page).click();
  await expect(bookmark(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(panel(page).getByRole('heading', { name: 'In this book' })).toBeVisible();
  await expect(panel(page).getByRole('tab', { name: 'All' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel(page)).toContainText('3 items');

  // Grouped by the PDF's bookmarks, in book order.
  await expect(panel(page).getByRole('heading', { level: 3 })).toHaveText([
    'Chapter 1',
    'Chapter 2',
    'Chapter 3',
  ]);
  await expect(rows(page)).toHaveText([
    '“Chapter 1, page 1.”Note · Where it starts.',
    '“Chapter 2, page 3.”Highlight',
    '“Chapter 3, page 5.”Thread · Define',
  ]);
  // A thread is a real link, so it can open in a new tab: ?at= and ?thread=.
  await expect(panel(page).getByRole('link', { name: /Thread · Define/ })).toHaveAttribute(
    'href',
    new RegExp(`^/read/${bookId}\\?at=.*[?&]thread=`),
  );

  await panel(page).getByRole('tab', { name: 'Notes' }).click();
  await expect(panel(page)).toContainText('2 items');
  await expect(rows(page)).toHaveCount(2);
  await expect(panel(page).getByRole('tabpanel')).toHaveAccessibleName('Notes');

  // The arrow keys move between the tabs (and don't turn the page).
  await page.keyboard.press('ArrowRight');
  await expect(panel(page).getByRole('tab', { name: 'Threads' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel(page)).toContainText('1 item');
  await expect(rows(page)).toHaveText(['“Chapter 3, page 5.”Thread · Define']);
  await expect(page.getByLabel('Page number')).toHaveValue('1');

  await panel(page).getByRole('button', { name: 'Close panel' }).click();
  await expect(panel(page)).toBeHidden();
  await expect(bookmark(page)).toHaveAttribute('aria-pressed', 'false');
});

test('a thread opens in place of the list and the book stays; Back returns to the list as it was', async ({
  page,
}) => {
  const bookId = await pdfWithHighlights(page);
  await page.goto(`/read/${bookId}`);
  await expect(page.getByLabel('Page number')).toHaveValue('1');

  await bookmark(page).click();
  await panel(page).getByRole('tab', { name: 'Threads' }).click();
  await panel(page)
    .getByRole('link', { name: /Thread · Define/ })
    .click();
  await expect(threadPanel(page)).toBeVisible();
  await expect(threadPanel(page)).toContainText('Chapter 3, page 5.');
  await expect(panel(page)).toBeHidden();
  // The book stays where the reader was.
  await expect(threadPanel(page).getByRole('button', { name: 'Go to page 5' })).toBeVisible();
  await expect(page.getByLabel('Page number')).toHaveValue('1');

  // Back: the list as it was left (the Threads tab), with the thread's row focused.
  await threadPanel(page).getByRole('button', { name: 'Back', exact: true }).click();
  await expect(threadPanel(page)).toBeHidden();
  await expect(panel(page)).toBeVisible();
  await expect(panel(page).getByRole('tab', { name: 'Threads' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel(page).getByRole('link', { name: /Thread · Define/ })).toBeFocused();
  await expect(page.getByLabel('Page number')).toHaveValue('1');

  // One panel at a time: the bookmark also puts the list back in place of the thread.
  await page.keyboard.press('Enter');
  await expect(threadPanel(page)).toBeVisible();
  await bookmark(page).click();
  await expect(panel(page)).toBeVisible();
  await expect(threadPanel(page)).toBeHidden();

  // Closing the thread leaves the book where it is.
  await panel(page)
    .getByRole('link', { name: /Thread · Define/ })
    .click();
  await threadPanel(page).getByRole('button', { name: 'Close', exact: true }).click();
  await expect(threadPanel(page)).toBeHidden();
  await expect(page.getByLabel('Page number')).toHaveValue('1');
});

test("a thread's Go to page moves the book to its highlight", async ({ page }, testInfo) => {
  const bookId = await pdfWithHighlights(page);
  await page.goto(`/read/${bookId}`);
  await expect(page.getByLabel('Page number')).toHaveValue('1');

  await bookmark(page).click();
  const link = panel(page).getByRole('link', { name: /Thread · Define/ });
  const threadId = new URL((await link.getAttribute('href'))!, 'http://x').searchParams.get('thread')!;
  // Answered, so the follow-up box shows.
  expect((await page.request.post(`/api/threads/${threadId}/chat`, { data: {} })).ok()).toBe(true);
  await link.click();
  await threadPanel(page).getByRole('button', { name: 'Go to page 5' }).click();
  await expect(page.getByLabel('Page number')).toHaveValue('5');
  if (testInfo.project.name === 'phone') {
    // On a phone the sheet would hide the highlight, so it gets out of the way.
    await expect(threadPanel(page)).toBeHidden();
  } else {
    await expect(threadPanel(page)).toBeVisible();
  }

  // Opened another way (a link, a tap on its highlight), the thread has Go to page but no Back.
  await page.goto(`/read/${bookId}?thread=${threadId}`);
  await expect(threadPanel(page).getByRole('button', { name: 'Go to page 5' })).toBeVisible();
  await expect(threadPanel(page).getByRole('button', { name: 'Back', exact: true })).toHaveCount(0);

  // A question being typed keeps the panel open, on a phone too.
  await threadPanel(page).getByRole('button', { name: 'Close', exact: true }).click();
  await bookmark(page).click();
  await panel(page)
    .getByRole('link', { name: /Thread · Define/ })
    .click();
  await expect(threadPanel(page)).toContainText('MOCK ANSWER');
  await threadPanel(page).getByLabel('Follow-up').fill('And this word?');
  await threadPanel(page).getByRole('button', { name: 'Go to page 5' }).click();
  await expect(page.getByLabel('Page number')).toHaveValue('5');
  await expect(threadPanel(page)).toBeVisible();
  await expect(threadPanel(page).getByLabel('Follow-up')).toHaveValue('And this word?');
});

test('a highlight or note opens its row in place; its Go to page moves the book', async ({ page }, testInfo) => {
  const bookId = await pdfWithHighlights(page);
  await page.goto(`/read/${bookId}`);
  await expect(page.getByLabel('Page number')).toHaveValue('1');

  await bookmark(page).click();
  const note = panel(page).getByRole('button', { name: /Chapter 1, page 1/ });
  const plain = panel(page).getByRole('button', { name: /Chapter 2, page 3/ });
  await note.click();
  await expect(note).toHaveAttribute('aria-expanded', 'true');
  await expect(panel(page)).toContainText('Where it starts.');
  await expect(panel(page).getByRole('link', { name: 'Go to page 1' })).toHaveAttribute(
    'href',
    new RegExp(`^/read/${bookId}\\?at=`),
  );

  // One row open at a time; the book has not moved.
  await plain.click();
  await expect(plain).toHaveAttribute('aria-expanded', 'true');
  await expect(note).toHaveAttribute('aria-expanded', 'false');
  await expect(panel(page)).toContainText('No note yet.');
  await expect(page.getByLabel('Page number')).toHaveValue('1');

  await panel(page).getByRole('link', { name: 'Go to page 3' }).click();
  await expect(page.getByLabel('Page number')).toHaveValue('3');
  await expect(page).toHaveURL(`/read/${bookId}`);
  if (testInfo.project.name === 'phone') {
    // On a phone the list is a sheet over the book, so it gets out of the way.
    await expect(panel(page)).toBeHidden();
  } else {
    await expect(panel(page)).toBeVisible();
    await expect(plain).toHaveAttribute('aria-expanded', 'true');
  }
});

test('in Whole page Go to page shows the top of its page', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Whole page and Fit width differ on a wide window');
  await page.addInitScript(() => localStorage.setItem('hmr.pdfFit', 'page'));
  const bookId = await pdfWithHighlights(page);
  await page.goto(`/read/${bookId}`);
  await expect(page.getByLabel('Page number')).toHaveValue('1');

  await bookmark(page).click();
  await panel(page)
    .getByRole('button', { name: /Chapter 2, page 3/ })
    .click();
  await panel(page).getByRole('link', { name: 'Go to page 3' }).click();
  await expect(page.getByLabel('Page number')).toHaveValue('3');
  // The highlight is near the top of its page, so placing it a third of the way down would put the top of the page out of view.
  await expect
    .poll(() =>
      page.locator('[data-slot="3"]').evaluate((slot) => {
        const view = slot.closest('.overflow-auto')!.getBoundingClientRect();
        return Math.abs(slot.getBoundingClientRect().top - view.top);
      }),
    )
    .toBeLessThan(1);
});

test("an EPUB's highlights are grouped by chapter; Go to names the chapter", async ({ page }) => {
  const bookId = await addBook(page, 'epub');
  const epubSelection = (seq: number, text: string, cfi: string) => ({
    bookId,
    segmentSeq: seq,
    text,
    prefix: '',
    anchor: { format: 'epub', cfi },
  });
  // Added out of order: the list is in book order.
  await addNote(page, bookId, epubSelection(2, 'quiet river', 'epubcfi(/6/6!/4/4,/1:7,/1:18)'), 'pink');
  await addNote(
    page,
    bookId,
    epubSelection(0, 'the quiet river', 'epubcfi(/6/2!/4/4,/1:6,/1:21)'),
    'blue',
    'Calm.',
  );
  const thread = await page.request.post('/api/threads', {
    data: { bookId, action: 'define', selection: epubSelection(1, 'C2 P1', 'epubcfi(/6/4!/4/4,/1:0,/1:5)'), scope: 'page' },
  });
  expect(thread.status()).toBe(201);
  await page.goto(`/read/${bookId}`);
  await expect(page.getByRole('banner')).toContainText('Chapter 1');

  await bookmark(page).click();
  await expect(panel(page).getByRole('heading', { level: 3 })).toHaveText(['Chapter 1', 'Chapter 2', 'Chapter 3']);

  // A thread opens without turning to its chapter; its button does.
  await panel(page)
    .getByRole('link', { name: /Thread · Define/ })
    .click();
  await expect(page.getByRole('banner')).toContainText('Chapter 1');
  await threadPanel(page).getByRole('button', { name: 'Go to Chapter 2' }).click();
  await expect(page.getByRole('banner')).toContainText('Chapter 2');

  // A note's row opens in place; its link goes to the chapter.
  await bookmark(page).click();
  await panel(page)
    .getByRole('button', { name: /“quiet river”/ })
    .click();
  await expect(page.getByRole('banner')).toContainText('Chapter 2');
  await panel(page).getByRole('link', { name: 'Go to Chapter 3' }).click();
  await expect(page.getByRole('banner')).toContainText('Chapter 3');
});

test('a book without highlights says so', async ({ page }) => {
  const bookId = await addBook(page, 'pdf');
  await page.goto(`/read/${bookId}`);
  await bookmark(page).click();
  await expect(panel(page)).toContainText('0 items');
  await expect(panel(page)).toContainText('Nothing here yet.');
  await panel(page).getByRole('tab', { name: 'Threads' }).click();
  await expect(panel(page)).toContainText('No threads yet.');
});
