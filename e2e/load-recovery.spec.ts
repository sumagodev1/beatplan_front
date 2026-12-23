import { expect, isRecoverableLoadFailure, MAX_RELOADS, NETWORK_CHANGED, shouldReload, test, type FailedLoad, type Page } from './fixtures';
import { actAs, expectScreenReady, trackErrors } from './helpers';

/**
 * Proof of the one load recovery in e2e/fixtures.ts.
 *
 * `route.abort` cannot make `net::ERR_NETWORK_CHANGED` (its codes, like CDP's Fetch.failRequest reasons, have no
 * "network changed"). The recovery is keyed on the exact error text, so the browser tests below point it at a
 * stand-in that `route.abort` can make — `net::ERR_INTERNET_DISCONNECTED` — and the decision with the real text is
 * checked as a pure function first. Everything else (which requests count, when the app counts as started, the reload
 * limit, the annotations, what still fails) runs for real in the browser.
 */
const STAND_IN = 'net::ERR_INTERNET_DISCONNECTED';
/** Imported by src/main.tsx itself: losing it stops the whole app from starting. */
const ENTRY_DEP = /\/src\/store\/session\.ts(\?|$)/;
/** A lazily loaded screen. */
const SCREEN = /\/src\/portals\/org\/Departments\.tsx(\?|$)/;

/** Aborts the first `times` requests matching `re` with `code`; returns how many requests were made. */
async function failFirst(page: Page, re: RegExp, code: string, times = 1) {
  let n = 0;
  await page.route(re, (route) => (n++ < times ? route.abort(code) : route.continue()));
  return () => n;
}

/** Client-side navigation (no new document), as a click on a menu link does. */
const spaNavigate = (page: Page, path: string) =>
  page.evaluate((p) => {
    history.pushState(null, '', p);
    dispatchEvent(new PopStateEvent('popstate'));
  }, path);

const recovered = (info: { annotations: { type: string; description?: string }[] }) => info.annotations.filter((a) => a.type === 'load-recovered');

test.describe('the decision (real error text)', () => {
  const f = (over: Partial<FailedLoad> = {}): FailedLoad => ({ url: 'http://x/src/main.tsx', resourceType: 'script', errorText: NETWORK_CHANGED, ...over });

  test('reloads only for a script/style lost to net::ERR_NETWORK_CHANGED when the app did not start, at most twice', () => {
    expect(NETWORK_CHANGED).toBe('net::ERR_NETWORK_CHANGED');
    expect(isRecoverableLoadFailure(f())).toBe(true);
    expect(isRecoverableLoadFailure(f({ resourceType: 'stylesheet' }))).toBe(true);
    for (const resourceType of ['document', 'fetch', 'xhr', 'image', 'font']) expect(isRecoverableLoadFailure(f({ resourceType }))).toBe(false);
    for (const errorText of ['net::ERR_FAILED', 'net::ERR_INTERNET_DISCONNECTED', 'net::ERR_CONNECTION_REFUSED', 'net::ERR_ABORTED', '']) expect(isRecoverableLoadFailure(f({ errorText }))).toBe(false);

    expect(shouldReload({ failures: [f()], outcome: 'not-started', reloads: 0 })).toBe(true);
    expect(shouldReload({ failures: [f()], outcome: 'not-started', reloads: MAX_RELOADS - 1 })).toBe(true);
    expect(shouldReload({ failures: [f()], outcome: 'not-started', reloads: MAX_RELOADS })).toBe(false);
    expect(shouldReload({ failures: [f()], outcome: 'mounted', reloads: 0 })).toBe(false);
    expect(shouldReload({ failures: [f()], outcome: null, reloads: 0 })).toBe(false);
    expect(shouldReload({ failures: [], outcome: 'not-started', reloads: 0 })).toBe(false);
    expect(shouldReload({ failures: [f({ errorText: 'net::ERR_FAILED' }), f({ resourceType: 'image' })], outcome: 'not-started', reloads: 0 })).toBe(false);
  });
});

test.describe('first load', () => {
  test.use({ recoverableLoadError: STAND_IN });

  test('a module of the first load cancelled once: one reload, the app starts, annotated, no error left', async ({ page }, info) => {
    const errors = trackErrors(page);
    const requests = await failFirst(page, ENTRY_DEP, 'internetdisconnected');
    await page.goto('/');
    await expect(page.locator('#root')).not.toBeEmpty();
    await expect(page.locator('#boot-error')).toHaveCount(0);
    expect(requests()).toBe(2);
    expect(recovered(info)).toHaveLength(1);
    expect(recovered(info)[0].description).toMatch(/net::ERR_INTERNET_DISCONNECTED on .*\/src\/store\/session\.ts.*reload 1\/2/);
    // The browser's "Failed to load resource" line for the recovered request is not an application error.
    expect(errors()).toEqual([]);
  });

  test('cancelled every time: two reloads, then the test fails with the reason', async ({ page }, info) => {
    const requests = await failFirst(page, ENTRY_DEP, 'internetdisconnected', Infinity);
    await expect(page.goto('/')).rejects.toThrow(/did not start after 2 reload\(s\).*session\.ts.*ERR_INTERNET_DISCONNECTED/);
    expect(requests()).toBe(3);
    expect(recovered(info)).toHaveLength(2);
  });

  test('another error is not recovered: the app stays down with its static message, nothing reloaded', async ({ page }, info) => {
    const errors = trackErrors(page);
    const requests = await failFirst(page, ENTRY_DEP, 'failed');
    await page.goto('/');
    await expect(page.getByRole('alert')).toContainText('Beatplan could not start');
    await expect(page.locator('#root')).toBeEmpty();
    expect(requests()).toBe(1);
    expect(recovered(info)).toHaveLength(0);
    expect(errors()).toContain('console.error: Failed to load resource: net::ERR_FAILED');
  });

  test('an empty page without a failed request is not reloaded either', async ({ page }, info) => {
    // The entry answers, but with nothing in it: no request fails, the app never renders.
    await page.route(/\/src\/main\.tsx(\?|$)/, (route) => route.fulfill({ contentType: 'text/javascript', body: 'export {};' }));
    await page.goto('/');
    await expect(page.locator('#root')).toBeEmpty();
    await expect(page.locator('#boot-error')).toBeHidden();
    expect(recovered(info)).toHaveLength(0);
  });
});

test.describe('during a test (the app is running)', () => {
  test.use({ recoverableLoadError: STAND_IN });

  test('a lazily loaded screen lost to the error: its "Try again" is pressed once and the screen loads', async ({ page }, info) => {
    const errors = trackErrors(page);
    await actAs(page, 'ORG');
    const requests = await failFirst(page, SCREEN, 'internetdisconnected');
    await page.goto('/org/departments');
    await expectScreenReady(page);
    await expect(page.locator('[data-chunk-error]')).toHaveCount(0);
    expect(requests()).toBe(2);
    expect(recovered(info)).toHaveLength(1);
    expect(recovered(info)[0].description).toMatch(/Departments\.tsx.*pressed "Try again" 1\/2/);
    expect(errors()).toEqual([]);
  });

  test('another error on a lazy screen: the app\'s message stays and nothing is pressed', async ({ page }, info) => {
    await actAs(page, 'ORG');
    const requests = await failFirst(page, SCREEN, 'failed');
    await page.goto('/org/departments');
    await expect(page.getByRole('heading', { level: 1, name: 'This page could not be loaded' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    expect(requests()).toBe(1);
    expect(recovered(info)).toHaveLength(0);
  });

  test('client-side navigation to a screen lost to the error: "Try again" pressed, the screen loads, same document', async ({ page }, info) => {
    await actAs(page, 'ORG');
    await page.goto('/org');
    await expectScreenReady(page);
    const requests = await failFirst(page, SCREEN, 'internetdisconnected');
    await spaNavigate(page, '/org/departments');
    await expect(page.getByRole('heading', { level: 1, name: 'Departments' })).toBeVisible();
    await expect(page.locator('[data-chunk-error]')).toHaveCount(0);
    expect(requests()).toBe(2);
    expect(recovered(info)).toHaveLength(1);
    expect(recovered(info)[0].description).toMatch(/Departments\.tsx while loading .*Departments\.tsx; pressed "Try again" 1\/2/);
  });

  test('an older lost script does not make a later chunk error with another cause recoverable', async ({ page }, info) => {
    await actAs(page, 'ORG');
    await page.goto('/org');
    await expectScreenReady(page);
    // A script lost to the recoverable error earlier in this document, unrelated to the screen below.
    await failFirst(page, /\/src\/lib\/utils\.ts\?stale$/, 'internetdisconnected');
    expect(await page.evaluate((u) => import(/* @vite-ignore */ u).then(() => 'loaded', () => 'lost'), '/src/lib/utils.ts?stale')).toBe('lost');
    // Later the screen's own file fails for another reason: its message stays and nothing is pressed.
    const requests = await failFirst(page, SCREEN, 'failed');
    await spaNavigate(page, '/org/departments');
    await expect(page.getByRole('heading', { level: 1, name: 'This page could not be loaded' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    expect(requests()).toBe(1);
    expect(recovered(info)).toHaveLength(0);
  });
});
