import { test as base, type Page, type Request, type Response, type TestInfo } from '@playwright/test';

/**
 * Every spec imports `test` from here (lint enforces it), so every `page` has one narrow recovery:
 *
 * When the machine's network interface changes during a page load, Chromium cancels the requests in flight with
 * `net::ERR_NETWORK_CHANGED`. If that hits a module script of the first load, the app's code never runs and the page
 * stays empty until the test times out — an environment failure, not an application one. Only then, the page is
 * reloaded (at most twice) and the test carries a `load-recovered` annotation.
 *
 * Nothing else is retried: another failed request, an error of the app, or an empty page without this exact error
 * still fails the test as before; no timeout is longer.
 *
 * During a test (the app already running) the same error on a lazily loaded screen shows the app's own "could not be
 * loaded" message; the handler below presses its "Try again" — what a person would do, without reloading, so the
 * test's state is kept. The app's own message is tested on its own in e2e/chunk-recovery.spec.ts and
 * e2e/preview/chunk-load.spec.ts.
 */
export * from '@playwright/test';

export const NETWORK_CHANGED = 'net::ERR_NETWORK_CHANGED';
export const MAX_RELOADS = 2;

/** The page's code files: what a module graph or a stylesheet needs to start. */
const CODE = new Set(['script', 'stylesheet']);

export interface FailedLoad {
  url: string;
  resourceType: string;
  errorText: string;
}

/** A failed request this recovery applies to: a script or stylesheet cancelled with exactly `errorText`. */
export function isRecoverableLoadFailure(f: FailedLoad, errorText = NETWORK_CHANGED): boolean {
  return CODE.has(f.resourceType) && f.errorText === errorText;
}

export type BootOutcome = 'mounted' | 'not-started';

/**
 * Whether to load the page again: only when this load lost code to the recoverable error, the app did not start
 * (index.html shows its static "could not start" message) and reloads are left.
 */
export function shouldReload(input: { failures: FailedLoad[]; outcome: BootOutcome | null; reloads: number }, errorText = NETWORK_CHANGED): boolean {
  if (input.outcome !== 'not-started') return false;
  if (input.reloads >= MAX_RELOADS) return false;
  return input.failures.some((f) => isRecoverableLoadFailure(f, errorText));
}

function toFailed(req: Request): FailedLoad {
  return { url: req.url(), resourceType: req.resourceType(), errorText: req.failure()?.errorText ?? '' };
}

/** Waits until the app rendered into #root or index.html showed its "could not start" message. */
async function bootOutcome(page: Page): Promise<BootOutcome> {
  const handle = await page.waitForFunction(() => {
    if (document.getElementById('root')?.hasChildNodes()) return 'mounted';
    const box = document.getElementById('boot-error');
    return box && !box.hidden ? 'not-started' : null;
  });
  return (await handle.jsonValue()) as BootOutcome;
}

interface Recovery {
  /** URLs whose failure was recovered from: their browser console line is not an application error. */
  recovered: Set<string>;
  errorText: string;
}

const recoveries = new WeakMap<Page, Recovery>();

/** For `trackErrors`: is this console error the browser's own line for a request this recovery handled? */
export function isRecoveredLoadNoise(page: Page, text: string, url: string | undefined): boolean {
  const r = recoveries.get(page);
  return !!r && !!url && r.recovered.has(url) && text === `Failed to load resource: ${r.errorText}`;
}

export async function installLoadRecovery(page: Page, info: TestInfo, errorText = NETWORK_CHANGED) {
  const state: Recovery = { recovered: new Set(), errorText };
  recoveries.set(page, state);
  // Scripts cancelled with the recoverable error since the last check, for the "Try again" handler below. A reload
  // below starts the app afresh and clears them.
  let lateFailures: FailedLoad[] = [];
  page.on('requestfailed', (req) => {
    const f = toFailed(req);
    if (f.resourceType === 'script' && isRecoverableLoadFailure(f, errorText)) lateFailures.push(f);
  });

  const goto = page.goto.bind(page);
  const reload = page.reload.bind(page);

  async function recover(navigate: () => Promise<Response | null>): Promise<Response | null> {
    let nav = navigate;
    for (let reloads = 0; ; reloads++) {
      const failures: FailedLoad[] = [];
      const onFailed = (req: Request) => failures.push(toFailed(req));
      page.on('requestfailed', onFailed);
      try {
        const res = await nav();
        if (!failures.some((f) => isRecoverableLoadFailure(f, errorText))) return res;
        const outcome = await bootOutcome(page);
        if (!shouldReload({ failures, outcome, reloads }, errorText)) {
          if (outcome === 'mounted') return res;
          throw new Error(`The app did not start after ${reloads} reload(s); failed code requests: ${failures.map((f) => `${f.url} (${f.errorText})`).join(', ')}`);
        }
        const lost = failures.filter((f) => isRecoverableLoadFailure(f, errorText));
        lost.forEach((f) => state.recovered.add(f.url));
        info.annotations.push({ type: 'load-recovered', description: `${errorText} on ${lost.map((f) => f.url).join(', ')}; app did not start; reload ${reloads + 1}/${MAX_RELOADS}` });
        lateFailures = [];
        nav = () => reload();
      } finally {
        page.off('requestfailed', onFailed);
      }
    }
  }

  page.goto = (url, options) => recover(() => goto(url, options));
  page.reload = (options) => recover(() => reload(options));

  // A lazily loaded screen lost to the recoverable error shows the app's message: press its "Try again" (at most
  // MAX_RELOADS times per test). The message for any other reason is left alone, so the test fails as before.
  let retries = 0;
  await page.addLocatorHandler(
    page.locator('[data-chunk-error]'),
    async (message) => {
      const lost = lateFailures;
      lateFailures = [];
      if (!lost.length || retries >= MAX_RELOADS) return;
      retries++;
      lost.forEach((f) => state.recovered.add(f.url));
      info.annotations.push({ type: 'load-recovered', description: `${errorText} on ${lost.map((f) => f.url).join(', ')}; pressed "Try again" ${retries}/${MAX_RELOADS}` });
      await message.getByRole('button', { name: 'Try again' }).click();
    },
    { noWaitAfter: true },
  );
}

export const test = base.extend<{ recoverableLoadError: string }>({
  /** The error that counts as a network change; e2e/load-recovery.spec.ts swaps in one `route.abort` can make. */
  recoverableLoadError: [NETWORK_CHANGED, { option: true }],
  page: async ({ page, recoverableLoadError }, provide, testInfo) => {
    await installLoadRecovery(page, testInfo, recoverableLoadError);
    await provide(page);
  },
});
