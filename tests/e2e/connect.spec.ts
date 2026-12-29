import { expect, test, type Page } from '@playwright/test';
import { REDIRECT_URI, registerClient, startAuthorization } from '../helpers/oauth';
import { OWNER } from '../helpers/users';

test.use({ storageState: 'tests/e2e/.auth/owner.json' });

let client: Awaited<ReturnType<typeof registerClient>>;

// A new client each time, so that none has been allowed before.
test.beforeEach(async ({ page }) => {
  client = await registerClient('Claude');
  // The program's own page is not on the internet.
  await page.route(`${new URL(REDIRECT_URI).origin}/**`, (route) => route.fulfill({ body: 'Back in the program' }));
});

test.afterEach(async () => {
  await client.remove();
});

const question = (page: Page) => page.getByRole('heading', { name: 'Let Claude read your library?' });
const allow = (page: Page) => page.getByRole('button', { name: 'Allow' });
const deny = (page: Page) => page.getByRole('button', { name: 'Deny' });
const deadLink = (page: Page) => page.getByRole('heading', { name: 'This link no longer works' });

async function expectBackWithCode(page: Page): Promise<void> {
  await expect(page.getByText('Back in the program')).toBeVisible();
  const url = new URL(page.url());
  expect(url.origin + url.pathname).toBe(REDIRECT_URI);
  expect(url.searchParams.get('code')).toBeTruthy();
}

async function newLink(): Promise<string> {
  const { authorizationId } = await startAuthorization(client.clientId);
  return `/oauth/consent?authorization_id=${authorizationId}`;
}

async function openQuestion(page: Page): Promise<string> {
  const link = await newLink();
  await page.goto(link);
  await expect(question(page)).toBeVisible();
  return link;
}

test('the question says who asks, what it can and cannot do, and where you go next', async ({ page }) => {
  await openQuestion(page);
  await expect(page.getByRole('heading', { name: 'It can read' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'It can’t' })).toBeVisible();
  await expect(page.getByRole('listitem')).toHaveCount(7);
  await expect(page.getByText('Either way, you go back to client.test.local.')).toBeVisible();
  for (const button of [allow(page), deny(page)]) {
    await expect(button).toBeInViewport({ ratio: 1 });
    expect((await button.boundingBox())!.height).toBe(44);
  }
  await page.reload();
  await expect(question(page)).toBeVisible();
});

test('Allow goes back with a code; the link is then used, and asking again skips the question', async ({ page }) => {
  const link = await openQuestion(page);
  await allow(page).click();
  await expectBackWithCode(page);

  await page.goto(link);
  await expect(deadLink(page)).toBeVisible();
  await expect(allow(page)).toHaveCount(0);

  await page.goto(await newLink());
  await expectBackWithCode(page);
});

test('Deny, by keyboard, goes back without a code', async ({ page }) => {
  await openQuestion(page);
  await expect(page.locator('body')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(allow(page)).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(deny(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL((url) => url.searchParams.get('error') === 'access_denied');
  expect(new URL(page.url()).searchParams.has('code')).toBe(false);
});

test('signing in returns to the question', async ({ page }) => {
  await page.context().clearCookies();
  await page.goto(await newLink());
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.getByLabel('Email').fill(OWNER.email);
  await page.getByLabel('Password').fill(OWNER.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(question(page)).toBeVisible();
});

test('signed out before answering: sign in first', async ({ page }) => {
  await openQuestion(page);
  await page.context().clearCookies();
  await allow(page).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
});

test('a link that is unknown or not complete says so and leads to the library', async ({ page }) => {
  await page.goto('/oauth/consent?authorization_id=no-such-request');
  await expect(deadLink(page)).toBeVisible();
  await expect(allow(page)).toHaveCount(0);
  await page.goto('/oauth/consent');
  await expect(deadLink(page)).toBeVisible();
  await page.getByRole('link', { name: 'Go to Library' }).click();
  await expect(page).toHaveURL(/\/library$/);
});

test('both buttons are off while the answer is sent; a failure says so and can be retried', async ({ page }) => {
  await openQuestion(page);
  const failures = ['500', 'offline'];
  let release = () => {};
  await page.route('**/api/oauth/consent', async (route) => {
    const failure = failures.shift();
    if (!failure) return route.continue();
    await new Promise<void>((resolve) => (release = resolve));
    return failure === '500' ? route.fulfill({ status: 500 }) : route.abort();
  });

  const alert = page.getByRole('alert').filter({ hasText: 'That didn’t go through' });
  for (let i = 0; i < 2; i++) {
    await allow(page).click();
    await expect(page.getByRole('button', { name: 'Allowing…' })).toBeDisabled();
    await expect(deny(page)).toBeDisabled();
    await expect(alert).toHaveCount(0);
    release();
    await expect(alert).toBeVisible();
  }
  await allow(page).click();
  await expectBackWithCode(page);
});
