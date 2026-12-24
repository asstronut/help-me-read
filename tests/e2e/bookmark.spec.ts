import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

test.use({ storageState: 'tests/e2e/.auth/owner.json' });

/** Six pages with contents, stored without going through the library UI. */
async function addPdf(page: Page): Promise<string> {
  const created = await page.request.post('/api/books', {
    data: { title: 'Marked Book', author: null, format: 'pdf', sizeBytes: 100 },
  });
  const { bookId, signedUploadUrl } = (await created.json()) as { bookId: string; signedUploadUrl: string };
  const put = await fetch(signedUploadUrl, {
    method: 'PUT',
    headers: { 'content-type': 'application/pdf' },
    body: readFileSync('tests/fixtures/contents.pdf'),
  });
  expect(put.ok).toBe(true);
  return bookId;
}

const bookmarkOnServer = async (page: Page, id: string) =>
  ((await (await page.request.get(`/api/books/${id}`)).json()) as { bookmark: { location: unknown } | null }).bookmark
    ?.location ?? null;

const setOnServer = async (page: Page, id: string, n: number) => {
  const res = await page.request.put(`/api/books/${id}/bookmark`, { data: { page: n, progress: n / 6, chapter: null } });
  expect(res.status()).toBe(204);
};

const pageInput = (page: Page) => page.getByLabel('Page number');
const unset = (page: Page) => page.getByRole('button', { name: 'Bookmark this page' });
const marked = (page: Page, n: number) => page.getByRole('button', { name: `Bookmark, page ${n}`, exact: true });
const menu = (page: Page) => page.getByRole('menu', { name: 'Bookmark' });
const item = (page: Page, name: string) => menu(page).getByRole('menuitem', { name, exact: true });
const toast = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });
/** The icon is filled only on the bookmarked page. */
const icon = (page: Page) => page.getByRole('button', { name: /^Bookmark/ }).locator('svg');
const expectFilled = (page: Page) => expect(icon(page)).toHaveAttribute('fill', 'currentColor');
const expectOutline = (page: Page) => expect(icon(page)).toHaveAttribute('fill', 'none');

async function jumpTo(page: Page, n: number) {
  await pageInput(page).fill(String(n));
  await pageInput(page).press('Enter');
  await expect(page.locator('[data-slot][aria-current="page"]')).toHaveAttribute('data-slot', String(n));
}

/** Opens the book at page 1 with its bookmark on page 2, then goes to page 5. */
async function openAway(page: Page): Promise<string> {
  const id = await addPdf(page);
  await setOnServer(page, id, 2);
  await page.goto(`/read/${id}`);
  await expect(pageInput(page)).toHaveValue('2');
  await expect(page.locator('[data-slot="2"] canvas')).toBeVisible();
  await jumpTo(page, 5);
  return id;
}

test.beforeEach(async ({ page }) => {
  const { books } = (await (await page.request.get('/api/books')).json()) as { books: { id: string }[] };
  for (const b of books) await page.request.delete(`/api/books/${b.id}`);
});

test('one click sets the bookmark, and it stays put while the reader browses', async ({ page }) => {
  test.slow(); // the first visit to a reader waits for `next dev` to compile it
  const id = await addPdf(page);
  await page.goto(`/read/${id}`);
  await expect(page.locator('[data-slot="1"] canvas')).toBeVisible({ timeout: 30_000 });
  await jumpTo(page, 2);
  await expectOutline(page);

  await unset(page).click();
  await expect(toast(page, 'Bookmarked page 2')).toBeVisible();
  await expect(menu(page)).toHaveCount(0);
  await expect(marked(page, 2)).toHaveAttribute('aria-haspopup', 'menu');
  await expectFilled(page);
  await expect.poll(() => bookmarkOnServer(page, id)).toEqual({ page: 2 });
  await expect(toast(page, 'Bookmarked page 2')).toHaveCount(0);

  await jumpTo(page, 5);
  await expect(marked(page, 2)).toBeVisible();
  await expectOutline(page);
  // The auto-saved place follows the reader; the bookmark does not.
  await expect
    .poll(async () => (await (await page.request.get(`/api/books/${id}/position`)).json()).location)
    .toEqual({ page: 5 });
  expect(await bookmarkOnServer(page, id)).toEqual({ page: 2 });
});

test('the button is a 44px target beside the others', async ({ page }) => {
  const id = await addPdf(page);
  await page.goto(`/read/${id}`);
  await expect(unset(page)).toBeInViewport({ ratio: 1 });
  const at = async (name: string) => (await page.getByRole('button', { name, exact: true }).boundingBox())!;
  const own = await at('Bookmark this page');
  expect([own.width, own.height]).toEqual([44, 44]);
  expect((await at('Reading settings')).x + 44).toBeLessThanOrEqual(own.x);
  expect(own.x + 44).toBeLessThanOrEqual((await at('Highlights and threads')).x);
});

test('away from it, the menu goes to it', async ({ page }) => {
  await openAway(page);
  await marked(page, 2).click();
  await expect(menu(page).getByRole('menuitem')).toHaveText([
    'Go to bookmark – p. 2',
    'Move bookmark here',
    'Remove bookmark',
  ]);
  await item(page, 'Go to bookmark – p. 2').click();
  await expect(menu(page)).toHaveCount(0);
  await expect(pageInput(page)).toHaveValue('2');
  await expect(page.locator('[data-slot="2"] canvas')).toBeInViewport();
  await expect(toast(page, 'On your bookmark')).toBeVisible();
  await expectFilled(page);
});

test('Move bookmark here moves it, and Undo puts it back', async ({ page }) => {
  const id = await openAway(page);
  await marked(page, 2).click();
  await item(page, 'Move bookmark here').click();
  await expect(toast(page, 'Bookmark moved to page 5')).toBeVisible();
  await expect(marked(page, 5)).toBeVisible();
  await expectFilled(page);
  await expect.poll(() => bookmarkOnServer(page, id)).toEqual({ page: 5 });

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(marked(page, 2)).toBeVisible();
  await expectOutline(page);
  await expect.poll(() => bookmarkOnServer(page, id)).toEqual({ page: 2 });
});

test('on the bookmarked page the menu only removes it, and Undo brings it back', async ({ page }) => {
  const id = await addPdf(page);
  await setOnServer(page, id, 2);
  await page.goto(`/read/${id}`);
  await marked(page, 2).click();
  await expect(menu(page).getByRole('menuitem')).toHaveText(['Remove bookmark']);
  await item(page, 'Remove bookmark').click();
  await expect(toast(page, 'Bookmark removed')).toBeVisible();
  await expect(unset(page)).toBeVisible();
  await expectOutline(page);
  await expect.poll(() => bookmarkOnServer(page, id)).toBeNull();

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(marked(page, 2)).toBeVisible();
  await expectFilled(page);
  await expect.poll(() => bookmarkOnServer(page, id)).toEqual({ page: 2 });
});

test('the book opens at the bookmark, not where the reader last was, with no toast', async ({ page }) => {
  const id = await openAway(page);
  await expect
    .poll(async () => (await (await page.request.get(`/api/books/${id}/position`)).json()).location)
    .toEqual({ page: 5 });
  await page.reload();
  await expect(page.locator('[data-slot="2"] canvas')).toBeInViewport();
  await expect(pageInput(page)).toHaveValue('2');
  await expect(page.getByRole('status')).toHaveCount(0);
});

test('coming back from the library also opens at the bookmark', async ({ page }) => {
  await openAway(page);
  // The reader stays mounted, hidden, while the library shows.
  for (let visit = 0; visit < 2; visit++) {
    await page.getByRole('link', { name: 'Library' }).click();
    await page.getByRole('link', { name: 'Marked Book' }).first().click();
    await expect(pageInput(page)).toHaveValue('2');
    await expect(page.locator('[data-slot="2"] canvas')).toBeInViewport();
    await jumpTo(page, 4);
  }
});

test('a link to a highlight opens at the highlight, and the bookmark stays', async ({ page }) => {
  const id = await addPdf(page);
  await setOnServer(page, id, 2);
  const at = { format: 'pdf', page: 4, rects: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.02 }] };
  await page.goto(`/read/${id}?at=${encodeURIComponent(JSON.stringify(at))}`);
  await expect(page.locator('[data-slot="4"] canvas')).toBeVisible();
  await expect(pageInput(page)).toHaveValue('4');
  await expect(marked(page, 2)).toBeVisible();
  expect(await bookmarkOnServer(page, id)).toEqual({ page: 2 });
});

test('the icon fills before the save answers', async ({ page }) => {
  const id = await addPdf(page);
  let answer!: () => void;
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/bookmark', async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(`/read/${id}`);
  await unset(page).click();
  await expect(marked(page, 1)).toBeVisible();
  await expectFilled(page);
  expect(await bookmarkOnServer(page, id)).toBeNull();
  answer();
  await expect.poll(() => bookmarkOnServer(page, id)).toEqual({ page: 1 });
});

for (const [when, fail] of [
  ['the server fails', { status: 500, body: '' }],
  ['the reader is offline', null],
] as const) {
  test(`when ${when}, the bookmark goes back and Try again saves it`, async ({ page }) => {
    const id = await openAway(page);
    await page.route('**/bookmark', (route) => (fail ? route.fulfill(fail) : route.abort('internetdisconnected')));
    await marked(page, 2).click();
    await item(page, 'Move bookmark here').click();
    const alert = page.getByRole('alert').filter({ hasText: 'Could not save the bookmark.' });
    await expect(alert).toBeVisible();
    await expect(marked(page, 2)).toBeVisible();
    await expectOutline(page);
    await expect(toast(page, 'Bookmark moved')).toHaveCount(0);
    expect(await bookmarkOnServer(page, id)).toEqual({ page: 2 });

    await page.unroute('**/bookmark');
    await alert.getByRole('button', { name: 'Try again' }).click();
    await expect(alert).toHaveCount(0);
    await expect(marked(page, 5)).toBeVisible();
    await expect.poll(() => bookmarkOnServer(page, id)).toEqual({ page: 5 });
  });
}

test('signed out, it says so and offers no Try again', async ({ page }) => {
  const id = await addPdf(page);
  await page.goto(`/read/${id}`);
  await page.route('**/bookmark', (route) => route.fulfill({ status: 401, body: '' }));
  await unset(page).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Signed out — bookmark not saved' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  await expect(unset(page)).toBeVisible();
});

test('the keyboard opens the menu, moves in it and closes it', async ({ page }) => {
  await openAway(page);
  await marked(page, 2).focus();
  await page.keyboard.press('Enter');
  await expect(item(page, 'Go to bookmark – p. 2')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(item(page, 'Move bookmark here')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(item(page, 'Remove bookmark')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);
  await expect(marked(page, 2)).toBeFocused();

  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(marked(page, 5)).toBeFocused();
  await expectFilled(page);
});

test('a page turn closes the menu and leaves the bookmark alone', async ({ page }) => {
  const id = await openAway(page);
  await marked(page, 2).click();
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(pageInput(page)).toHaveValue('6');
  await expect(menu(page)).toHaveCount(0);
  await expect(marked(page, 2)).toBeVisible();
  // Back on the page the menu was opened on, it stays closed.
  await page.keyboard.press('ArrowLeft');
  await expect(pageInput(page)).toHaveValue('5');
  await expect(menu(page)).toHaveCount(0);
  expect(await bookmarkOnServer(page, id)).toEqual({ page: 2 });
});

test('with the highlights panel open the menu works, and Aa closes it', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'on a phone the panel and the menu are sheets over the book');
  await openAway(page);
  await page.getByRole('button', { name: 'Highlights and threads' }).click();
  const panel = page.getByRole('complementary', { name: 'In this book' });
  await expect(panel).toBeVisible();
  await marked(page, 2).click();
  await expect(menu(page)).toBeVisible();
  const card = (await menu(page).boundingBox())!;
  expect(card.x + card.width).toBeLessThan((await panel.boundingBox())!.x);

  await page.getByRole('button', { name: 'Reading settings' }).click();
  await expect(menu(page)).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Reading settings' })).toBeVisible();
  await page.keyboard.press('Escape');

  await marked(page, 2).click();
  await item(page, 'Go to bookmark – p. 2').click();
  await expect(pageInput(page)).toHaveValue('2');
  await expect(panel).toBeVisible();
});

test('on a phone the menu is a sheet, and a tap above it closes it', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone');
  await openAway(page);
  await marked(page, 2).tap();
  const box = (await item(page, 'Remove bookmark').boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(44);
  await expect.poll(async () => (await item(page, 'Remove bookmark').boundingBox())!.y).toBeGreaterThan(700);
  await page.touchscreen.tap(180, 300);
  await expect(menu(page)).toHaveCount(0);
  await expect(pageInput(page)).toHaveValue('5');
});
