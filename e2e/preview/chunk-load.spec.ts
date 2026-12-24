import { expect, test, type Page } from '../fixtures';

/**
 * The production build (vite build + vite preview, mock API): what a person sees when the app's code cannot be
 * downloaded — the connection drops or changes while a screen loads, or a new deployment removed the old files.
 * Never a blank page or an endless loader, a "Try again" that really loads the file again, no reload the person did
 * not ask for (unsaved input elsewhere stays) and no reload loop.
 */

/** The Super Admin "Organizations" screen chunk of the build (hashed name). */
const TENANTS_CHUNK = /\/assets\/Tenants-[\w-]+\.js$/;
/** The page's own stylesheet of the build (in <head>). */
const ENTRY_STYLE = /\/assets\/index-[\w-]+\.css$/;
/** The entry chunk of the build (in <head>). */
const ENTRY_CHUNK = /\/assets\/index-[\w-]+\.js$/;

/** Mock-API dev seed (src/auth/mock/mockAuth.ts) — not a secret. */
async function signInPlatform(page: Page) {
  await page.goto('/sa/login');
  await page.getByLabel('Work e-mail').fill('superadmin@beatplan.local');
  await page.getByLabel('Password', { exact: true }).fill('ChangeMe!2026');
  await page.getByRole('button', { name: 'Sign in to platform console' }).click();
  await expect(page).toHaveURL(/\/sa$/);
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
}

/** Counts document loads (a reload counts; the app's own route changes do not). */
function countLoads(page: Page) {
  let n = 0;
  page.on('load', () => n++);
  return () => n;
}

/** Marks this page instance: the mark is gone after any reload. */
const mark = (page: Page) => page.evaluate(() => ((window as unknown as { __kept: boolean }).__kept = true));
const stillSamePage = (page: Page) => page.evaluate(() => (window as unknown as { __kept?: boolean }).__kept === true);

const openOrganizations = (page: Page) => page.getByRole('link', { name: 'Organizations', exact: true }).click();
const pageMessage = (page: Page) => page.getByRole('heading', { level: 1, name: 'This page could not be loaded' });

test('the entry cannot be downloaded: a plain message instead of a blank page; its Try again starts the app', async ({ page }) => {
  let n = 0;
  await page.route(ENTRY_CHUNK, (route) => (n++ === 0 ? route.abort('internetdisconnected') : route.continue()));
  const loads = countLoads(page);
  await page.goto('/');
  const box = page.getByRole('alert');
  await expect(box.getByRole('heading', { name: 'Beatplan could not start' })).toBeVisible();
  await expect(page.locator('#root')).toBeEmpty();
  expect(loads()).toBe(1);
  await box.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('#root')).not.toBeEmpty();
  await expect(page.locator('#boot-error')).toHaveCount(0);
  expect(n).toBe(2);
  expect(loads()).toBe(2);
});

test('a screen chunk lost on the way: message with Try again, which really loads it; no reload, input elsewhere kept', async ({ page }) => {
  await signInPlatform(page);
  let n = 0;
  await page.route(TENANTS_CHUNK, (route) => (n++ === 0 ? route.abort('internetdisconnected') : route.continue()));
  const loads = countLoads(page);
  await mark(page);
  await openOrganizations(page);
  await expect(pageMessage(page)).toBeVisible();
  await expect(page.getByText('The connection dropped or changed while the page was loading.')).toBeVisible();
  // The rest of the app is still there and still the same page: nothing reloaded by itself.
  await expect(page.getByRole('link', { name: 'Organizations', exact: true })).toBeVisible();
  expect(await stillSamePage(page)).toBe(true);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Organizations' })).toBeVisible();
  await expect(page.locator('[data-chunk-error]')).toHaveCount(0);
  expect(n).toBe(2);
  expect(loads()).toBe(0);
  expect(await stillSamePage(page)).toBe(true);
});

for (const gone of [
  { name: 'a 404', answer: { status: 404, contentType: 'text/plain', body: 'Not found' } },
  { name: 'the index page instead of the file', answer: { status: 200, contentType: 'text/html', body: '<!doctype html><title>Beatplan</title>' } },
]) {
  test(`after a deployment the old chunk is gone (${gone.name}): Try again says so and offers a reload, which gets the new version`, async ({ page }) => {
    await signInPlatform(page);
    let n = 0;
    await page.route(TENANTS_CHUNK, (route) => {
      n++;
      return route.fulfill(gone.answer);
    });
    const loads = countLoads(page);
    await openOrganizations(page);
    await expect(pageMessage(page)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Reload page' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByText('If Beatplan was just updated, reload the page')).toBeVisible();
    expect(n).toBe(2);
    expect(loads()).toBe(0);
    // The person asks for the reload; the "new deployment" serves the file again.
    await page.unroute(TENANTS_CHUNK);
    await page.getByRole('button', { name: 'Reload page' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Organizations' })).toBeVisible();
    expect(loads()).toBe(1);
  });
}

test('a chunk that never arrives: the message after the time limit, not an endless loader', async ({ page }) => {
  await page.clock.install();
  await signInPlatform(page);
  await page.route(TENANTS_CHUNK, () => {
    /* never answered */
  });
  // The time limit starts when the chunk is asked for.
  const asked = page.waitForRequest(TENANTS_CHUNK);
  await openOrganizations(page);
  await asked;
  await expect(pageMessage(page)).toHaveCount(0);
  await page.clock.fastForward(30_000);
  await expect(pageMessage(page)).toBeVisible();
  await expect(page.getByText('The page is taking too long to load.')).toBeVisible();
  await expect(page.locator('[data-screen-skeleton]')).toHaveCount(0);
});

test('the page stylesheet cannot be downloaded: the same plain message, not an unstyled app; Try again starts it styled', async ({ page }) => {
  let n = 0;
  await page.route(ENTRY_STYLE, (route) => (n++ === 0 ? route.abort('internetdisconnected') : route.continue()));
  const loads = countLoads(page);
  await page.goto('/');
  const box = page.getByRole('alert');
  await expect(box.getByRole('heading', { name: 'Beatplan could not start' })).toBeVisible();
  await expect(page.locator('#root')).toBeEmpty();
  expect(loads()).toBe(1);
  await box.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('#root')).not.toBeEmpty();
  await expect(page.locator('#boot-error')).toHaveCount(0);
  expect(n).toBe(2);
  expect(await page.evaluate(() => Array.from(document.styleSheets).some((s) => /\/assets\/index-[\w-]+\.css$/.test(s.href ?? '') && s.cssRules.length > 0))).toBe(true);
});

test('a stylesheet a screen adds after the start fails: the app stays (the screen reports it), no static message', async ({ page }) => {
  await signInPlatform(page);
  await page.route(/\/assets\/late-[\w-]+\.css$/, (route) => route.abort('internetdisconnected'));
  const failed = await page.evaluate(
    () =>
      new Promise<boolean>((resolve) => {
        const link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/assets/late-x1.css' });
        link.onerror = () => resolve(true);
        link.onload = () => resolve(false);
        document.head.appendChild(link);
      }),
  );
  expect(failed).toBe(true);
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await expect(page.getByText('Beatplan could not start')).toHaveCount(0);
});
