import { expect, test } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { actAs, axeScan, expectScreenReady, slug, trackErrors } from './helpers';

/**
 * axe-core WCAG 2.1 A/AA + 2.2 AA scan on key pages: no "serious" or "critical" violations.
 * Every run writes the full findings to test-results/a11y/<project>/<page>.json.
 *
 * KNOWN_RULES lists axe rules temporarily excluded pending a fix (currently none: the
 * color-contrast issue was fixed by darkening --color-ink-4 to #6b7585 — see docs/A11Y_REPORT.md).
 */
const KNOWN_RULES: string[] = [];

const PAGES: { path: string; persona?: 'ORG' | 'MANAGER' | 'EMPLOYEE'; heading?: boolean }[] = [
  { path: '/' },
  { path: '/login' },
  // Phase 2 auth pages and screens
  { path: '/login/DEMO' },
  { path: '/login/forgot' },
  { path: '/sa/login' },
  { path: '/sa/forgot-password' },
  { path: '/sa/reset-password?token=x' },
  { path: '/sa/security' },
  { path: '/org/devices', persona: 'ORG' },
  { path: '/me/profile', persona: 'EMPLOYEE' },
  { path: '/org/profile', persona: 'ORG' },
  { path: '/org/devices?tab=sessions', persona: 'ORG' },
  { path: '/sa' },
  { path: '/sa/tenants' },
  { path: '/sa/tenants/new' },
  { path: '/sa/tenants/ten_nova' },
  { path: '/sa/tenants/ten_nova?tab=subscription' },
  { path: '/sa/tenants/ten_nova?tab=entitlements' },
  { path: '/sa/tenants/ten_nova?tab=quotas' },
  { path: '/sa/tenants/ten_nova?tab=branding' },
  { path: '/sa/tenants/ten_nova?tab=config' },
  { path: '/sa/tenants/ten_nova?tab=payments' },
  { path: '/sa/plans' },
  { path: '/sa/plans?tab=features' },
  { path: '/sa/subscriptions' },
  { path: '/sa/jobs' },
  { path: '/sa/audit' },
  { path: '/sa/app-versions' },
  { path: '/sa/banners' },
  { path: '/sa/support' },
  // Phase 3 close-out screens
  { path: '/sa/users' },
  { path: '/sa/usage' },
  { path: '/sa/settings' },
  { path: '/sa/blueprints' },
  { path: '/sa/blueprints/STANDARD' },
  { path: '/sa/tenants/ten_nova?tab=users' },
  { path: '/sa/tenants/ten_nova?tab=devices' },
  { path: '/sa/tenants/ten_nova?tab=hierarchy' },
  { path: '/sa/tenants/ten_nova?tab=audit' },
  { path: '/sa/reset-password?token=x&invite=1' },
  { path: '/org/subscription', persona: 'ORG' },
  { path: '/org/users', persona: 'ORG' },
  { path: '/org', persona: 'ORG' },
  { path: '/org/employees', persona: 'ORG' },
  { path: '/org/approvals', persona: 'ORG' },
  // Phase 5: hierarchy tree
  { path: '/org/hierarchy', persona: 'ORG' },
  { path: '/org/hierarchy?view=chart', persona: 'ORG' },
  { path: '/org/hierarchy/assignments', persona: 'ORG' },
  { path: '/org/hierarchy/restructure', persona: 'ORG' },
  { path: '/org/territories', persona: 'ORG' },
  { path: '/mgr', persona: 'MANAGER' },
  { path: '/me', persona: 'EMPLOYEE' },
  { path: '/m', persona: 'EMPLOYEE', heading: false },
];

async function scan(page: import('@playwright/test').Page, p: (typeof PAGES)[number], project: string) {
  if (p.persona) await actAs(page, p.persona);
  trackErrors(page);
  await page.goto(p.path);
  if (p.heading === false) await page.waitForLoadState('networkidle');
  else await expectScreenReady(page);
  const violations = await axeScan(page);
  const dir = join('test-results', 'a11y', project);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, `${slug(p.path)}.json`),
    JSON.stringify(
      violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.map((n) => ({ target: n.target.join(' '), summary: n.failureSummary })) })),
      null,
      2,
    ),
  );
  return violations;
}

const fmt = (vs: Awaited<ReturnType<typeof axeScan>>) => vs.map((v) => `${v.impact} ${v.id}: ${v.help} (${v.nodes.length} nodes) e.g. ${v.nodes[0]?.target.join(' ')}`);

for (const p of PAGES) {
  test(`a11y ${p.path}: no serious/critical violations (excluding known: ${KNOWN_RULES.join(', ')})`, async ({ page }, info) => {
    const violations = await scan(page, p, info.project.name);
    expect(fmt(violations.filter((v) => !KNOWN_RULES.includes(v.id))), `serious/critical axe violations on ${p.path}`).toEqual([]);
  });

  test(`a11y ${p.path}: color contrast`, async ({ page }, info) => {
    const violations = await scan(page, p, info.project.name);
    expect(fmt(violations.filter((v) => KNOWN_RULES.includes(v.id)))).toEqual([]);
  });
}
