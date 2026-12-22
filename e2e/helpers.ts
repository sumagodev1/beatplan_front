import { expect, type Page, type TestInfo } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Console noise that is not an application error. */
const IGNORED_CONSOLE = [/Download the React DevTools/i, /\[vite\]/i];

/** Collects console errors and uncaught exceptions for the lifetime of the page. */
export function trackErrors(page: Page): () => string[] {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    if (IGNORED_CONSOLE.some((re) => re.test(text))) return;
    errors.push(`console.error: ${text}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  return () => errors;
}

export function slug(path: string): string {
  return path.replace(/^\/+/, '').replace(/[^a-zA-Z0-9]+/g, '_') || 'root';
}

/** Full-page screenshot for UI review: test-results/ui-review/<project>/<name>.png */
export async function reviewShot(page: Page, info: TestInfo, name: string) {
  const dir = join(root, 'test-results', 'ui-review', info.project.name);
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name}.png`), fullPage: true });
}

/** Waits for lazy chunks + loaders to settle and a top-level heading to be visible. */
export async function expectScreenReady(page: Page) {
  await page.waitForLoadState('networkidle');
  await expect(page.locator('[data-screen-skeleton]')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator('.animate-spin')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator('h1').first()).toBeVisible();
}

/** Dev-only hook installed by src/devtools.ts. */
export async function actAs(page: Page, portal: 'ORG' | 'MANAGER' | 'EMPLOYEE') {
  await page.goto('/');
  await page.waitForFunction(() => '__bp' in window);
  const persona = await page.evaluate((p) => (window as unknown as { __bp: { actAs(p: string): { userId: string } | undefined } }).__bp.actAs(p), portal);
  expect(persona, `a ${portal} persona exists in the sample tenant`).toBeTruthy();
}

export interface PortalRoutes {
  portal: 'sa' | 'org' | 'mgr' | 'me';
  paths: string[];
}

/** Reads the route table straight from src/app/screens.ts so new screens are covered automatically. */
export function routeTable(): PortalRoutes[] {
  const src = readFileSync(join(root, 'src/app/screens.ts'), 'utf8');
  const block = (name: string) => {
    const m = new RegExp(`export const ${name}[^=]*=\\s*\\[([\\s\\S]*?)\\n\\];`).exec(src);
    if (!m) throw new Error(`Route table ${name} not found`);
    return [...m[1].matchAll(/path:\s*'([^']*)'/g)].map((x) => x[1]);
  };
  return [
    { portal: 'sa', paths: block('SA_ROUTES') },
    { portal: 'org', paths: block('ORG_ROUTES') },
    { portal: 'mgr', paths: block('MANAGER_ROUTES') },
    { portal: 'me', paths: block('EMPLOYEE_ROUTES') },
  ];
}

type Bp = { ws(): Record<string, { id?: string; key?: string; code?: string; isSystem?: boolean; isActive?: boolean }[]>; tenants(): [string, string, string][]; tenantApi(m: string, p: string, b?: unknown): Promise<unknown> };

/** Concrete values for `:param` segments, taken from the live sample workspace. */
export async function routeParams(page: Page): Promise<Record<string, string>> {
  return page.evaluate(async () => {
    const bp = (window as unknown as { __bp: Bp }).__bp;
    // Phase 7 beats live in the org-core mock (not the prototype workspace): the first beat from the API.
    const beats = (await bp.tenantApi('GET', '/admin/beats').catch(() => [])) as { id: string }[];
    // Phase 8: plans, replanning events and issues live in the planning mock.
    const plans = (await bp.tenantApi('GET', '/admin/plans?pageSize=1').catch(() => [])) as { id: string }[];
    const events = (await bp.tenantApi('GET', '/admin/replanning-events?pageSize=1').catch(() => [])) as { id: string }[];
    const issues = (await bp.tenantApi('GET', '/admin/issues?pageSize=1').catch(() => [])) as { id: string }[];
    // Phase 9: visits live in the fieldwork mock (`visits/:id`).
    const visits = (await bp.tenantApi('GET', '/admin/visits?pageSize=1').catch(() => [])) as { id: string }[];
    const ws = bp.ws();
    const entity = ws.entities.find((e) => !e.isSystem && e.isActive) ?? ws.entities[0];
    return {
      tenantId: bp.tenants()[0][0],
      code: 'FMCG',
      employeeId: ws.employees[0].id!,
      userId: ws.employees[0].id!,
      roleId: ws.roles[0].id!,
      customerId: ws.customers[0].id!,
      planId: plans[0]?.id ?? ws.beatPlans[0].id!,
      eventId: events[0]?.id ?? 'none',
      issueId: issues[0]?.id ?? 'none',
      id: visits[0]?.id ?? 'none',
      beatId: beats[0]?.id ?? 'none',
      entityKey: entity.key!,
      reportCode: 'RPT-01',
    };
  });
}

export function fillParams(path: string, params: Record<string, string>): string {
  return path.replace(/:([A-Za-z]+)/g, (_, k: string) => {
    if (!(k in params)) throw new Error(`No sample value for :${k}`);
    return encodeURIComponent(params[k]);
  });
}

export const SERIOUS = ['serious', 'critical'];

export async function axeScan(page: Page) {
  // Drawers and dialogs slide / fade in: contrast measured mid-animation is not what people see.
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getComputedTiming().iterations === Infinity));
  // [data-a11y-preview]: live previews of an organization's own brand colours (contrast is reported in the UI instead).
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).exclude('[data-a11y-preview]').analyze();
  return results.violations.filter((v) => SERIOUS.includes(v.impact ?? ''));
}

/** Toasts fade in over the page: close them before an axe scan (contrast is measured mid-animation otherwise). */
export async function dismissToasts(page: Page) {
  const btn = page.getByRole('button', { name: 'Dismiss notification' });
  await expect(async () => {
    while ((await btn.count()) > 0) await btn.first().click({ timeout: 1000 }).catch(() => undefined);
    await expect(btn).toHaveCount(0, { timeout: 500 });
  }).toPass({ timeout: 10_000 });
}
