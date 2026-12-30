/**
 * Phase 11 §9 (v2.1): the eight menu entries of §13.B1 have routes from the start, gated by the same menu item (key,
 * permissions, module) as the server menu, and show "Not available yet" until their module lands; the release check
 * stays red while one is left.
 */
import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { EMP_NAV, MGR_NAV, ORG_NAV } from '@/app/nav';
import { routeGate } from '@/app/routeGate';
import { EMPLOYEE_ROUTES, MANAGER_ROUTES, ORG_ROUTES } from '@/app/screens';
import { SERVER_SEED } from '@/api/generated/rbac-seed';
import { INSIGHTS_ROUTES, releaseProblems, sampleImports } from '@/app/releaseCheck';
import NotAvailableYet from './NotAvailableYet';

const NEW = [
  ['/org', ORG_ROUTES, ORG_NAV, 'reports/exports', 'org-exports'],
  ['/org', ORG_ROUTES, ORG_NAV, 'calendar', 'org-calendar-view'],
  ['/org', ORG_ROUTES, ORG_NAV, 'map', 'org-map'],
  ['/org', ORG_ROUTES, ORG_NAV, 'settings/dashboards', 'org-dashboards'],
  ['/org', ORG_ROUTES, ORG_NAV, 'settings/kpis', 'org-kpis'],
  ['/mgr', MANAGER_ROUTES, MGR_NAV, 'calendar', 'mgr-calendar'],
  ['/mgr', MANAGER_ROUTES, MGR_NAV, 'map', 'mgr-map'],
  ['/me', EMPLOYEE_ROUTES, EMP_NAV, 'calendar', 'me-calendar'],
] as const;
/** SERVER-PENDING (B9): these screens are built and stay hidden in live mode until the server has their routes. */
const B9_PENDING: readonly string[] = ['org-calendar-view', 'org-map', 'mgr-calendar', 'mgr-map', 'me-calendar'];
type SeedNav = { key: string; route: string | null; permissionKeys: string[]; moduleKey: string | null };
const seedNav = SERVER_SEED.navigation as unknown as SeedNav[];

describe('§13.B1 menu entries without a screen yet', () => {
  it.each(NEW.map((n) => [`${n[0]}/${n[3]}`, n] as const))('%s: live route with its navKey; the built-in item gates like the server item', (_p, [base, routes, nav, path, key]) => {
    const route = routes.find((r) => r.path === path);
    // calendar and map wait for the server's B9 routes: built, but not live yet (P11-W82)
    expect(route).toMatchObject({ navKey: key, live: !B9_PENDING.includes(key) });
    const item = nav.flatMap((g) => g.items).find((i) => i.key === key)!;
    const server = seedNav.find((n) => n.key === key)!;
    expect(item.to).toBe(server.route);
    expect(`${base}/${path}`).toBe(server.route);
    const perms = item.perm === undefined ? [] : Array.isArray(item.perm) ? item.perm : [item.perm];
    expect([...perms].sort()).toEqual([...server.permissionKeys].sort());
    expect(item.module ?? null).toBe(server.moduleKey);
  });
  it('Reports opens with report.standard.view only, as the server menu', () => {
    expect(ORG_NAV.flatMap((g) => g.items).find((i) => i.key === 'org-reports')?.perm).toBe('report.standard.view');
    expect(seedNav.find((n) => n.key === 'org-reports')?.permissionKeys).toEqual(['report.standard.view']);
  });
  it('the organization gate resolves each new path to its item (denied / module off then win over the page)', () => {
    expect(routeGate('ORG', ORG_NAV, '/org/reports/exports').item?.key).toBe('org-exports');
    expect(routeGate('ORG', ORG_NAV, '/org/settings/kpis').item?.key).toBe('org-kpis');
    expect(
      routeGate(
        'ORG',
        ORG_NAV.filter((g) => !g.items.some((i) => i.key === 'org-map')),
        '/org/map',
      ).closed,
    ).toBe(true);
    expect(routeGate('MANAGER', MGR_NAV, '/mgr/map').item?.key).toBe('mgr-map');
    expect(routeGate('EMPLOYEE', EMP_NAV, '/me/calendar').item?.key).toBe('me-calendar');
  });
});

describe('NotAvailableYet', () => {
  it('says so honestly, with only a way to the start page (no sample data, no date, no dead button)', () => {
    render(
      <MemoryRouter initialEntries={['/mgr/map']}>
        <NotAvailableYet />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Not available yet' })).toBeTruthy();
    expect(screen.getByText('This page is still being built. Your data is not affected.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Go to my start page' }).getAttribute('href')).toBe('/mgr');
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.getByTestId('not-available-yet').textContent).not.toMatch(/\d/);
  });
});

describe('npm run check:release', () => {
  const script = resolve(__dirname, '../../../scripts/check-release.mjs');
  it('loads the real routes and is red while a route loads NotAvailableYet or an insights route is not live (as now); no live page reads sample data', () => {
    const res = spawnSync(process.execPath, [script], { encoding: 'utf8', timeout: 120_000 });
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("ORG_ROUTES 'settings/dashboards' still shows NotAvailableYet");
    // calendar and map have their screens; they are not live until the server has B9's routes (P11-W82)
    for (const p of ["ORG_ROUTES 'calendar'", "ORG_ROUTES 'map'", "MANAGER_ROUTES 'calendar'", "MANAGER_ROUTES 'map'", "EMPLOYEE_ROUTES 'calendar'"]) {
      expect(res.stderr).toContain(`${p} is an insights route that is not live`);
      expect(res.stderr).not.toContain(`${p} still shows NotAvailableYet`);
    }
    // W5: the standard reports read the server only (B6a)
    for (const p of ["ORG_ROUTES 'reports'", "ORG_ROUTES 'reports/view/:reportCode'", "MANAGER_ROUTES 'reports'", "MANAGER_ROUTES 'reports/view/:reportCode'"])
      expect(res.stderr).not.toContain(`${p} `);
    // W2: the four dashboards and Performance read the server only
    for (const p of ["ORG_ROUTES ''", "MANAGER_ROUTES ''", "MANAGER_ROUTES 'performance'", "EMPLOYEE_ROUTES ''"]) expect(res.stderr).not.toContain(p);
    // organization settings, devices and profile read the server only since the second review of eeab479
    for (const p of ["ORG_ROUTES 'settings'", "ORG_ROUTES 'devices'", "'profile'", "'employees/:employeeId'"]) expect(res.stderr).not.toContain(p);
    expect(res.stderr).not.toContain('reads sample data');
    expect(res.stdout).toContain('checked 135 routes (126 live) in 4 portals');
    expect(res.stderr).not.toContain("'settings/kpis'");
  }, 130_000);
});

describe('npm run check:release follows what a page really reaches (second review of eeab479)', () => {
  const script = resolve(__dirname, '../../../scripts/check-release.mjs');
  it('relative imports, re-exports in another module and a wrapped placeholder are found; a clean page passes', () => {
    const res = spawnSync(process.execPath, [script], { encoding: 'utf8', timeout: 120_000, env: { ...process.env, SCREENS_MODULE: '/src/app/releaseFixture/screens.ts' } });
    expect(res.stdout).toContain('checked 6 routes (6 live)');
    expect(res.stderr).toContain("FIXTURE_ROUTES 'relative' is live but reads sample data (src/app/releaseFixture/RelativeRead.tsx: getWs from @/store/workspaces)");
    expect(res.stderr).toContain("FIXTURE_ROUTES 'reexport' is live but reads sample data (src/app/releaseFixture/sampleBridge.ts: useWorkspace from @/hooks)");
    expect(res.stderr).toContain("FIXTURE_ROUTES 'wrapped' still shows NotAvailableYet");
    expect(res.stderr).not.toContain("'clean'");
    // a sampleOnly() part is a dynamic import that live mode never loads
    expect(res.stderr).not.toContain("'sample-only'");
    // a sample part loaded lazily without sampleOnly() renders in live mode: it is found (review of 9e7203e)
    expect(res.stderr).toContain("FIXTURE_ROUTES 'lazy-sample' is live but reads sample data (src/app/releaseFixture/RelativeRead.tsx: getWs from @/store/workspaces)");
  }, 130_000);
});

describe('release rules (src/app/releaseCheck.ts)', () => {
  const built = () => null;
  const all = () => Object.entries(INSIGHTS_ROUTES).flatMap(([list, paths]) => paths.map((path) => ({ list, path, live: true, component: built as unknown, samples: [] as string[] })));
  it('is green once every insights route loads a built page, is live and reads no sample data', () => {
    expect(releaseProblems(all(), NotAvailableYet)).toEqual([]);
  });
  it('looks at the loaded component, a missing route, the live flag and sample reads', () => {
    const routes = all();
    routes[0].component = NotAvailableYet;
    routes[1].live = false;
    routes[2].samples = ['src/portals/org/X.tsx: useWorkspace from @/hooks'];
    expect(releaseProblems(routes.slice(0, -1), NotAvailableYet)).toEqual([
      `${routes[0].list} '${routes[0].path}' still shows NotAvailableYet`,
      `${routes[1].list} '${routes[1].path}' is an insights route that is not live`,
      `${routes[2].list} '${routes[2].path}' is live but reads sample data (src/portals/org/X.tsx: useWorkspace from @/hooks)`,
      `EMPLOYEE_ROUTES 'calendar' has no route`,
    ]);
  });
  it('sample data: the workspace store, seeds, sample reports and KPI engine, and the hooks that read the sample workspace only', () => {
    const imp = (from: string, ...names: string[]) => ({ file: 'f.tsx', from, names });
    expect(sampleImports([imp('@/hooks', 'useTerm', 'usePerms', 'useTenant'), imp('@/api', 'ApiError'), imp('@/features/platform/ui', 'useWorkspaceName')])).toEqual([]);
    expect(sampleImports([imp('@/hooks', 'useTerm', 'useMe'), imp('@/store/workspaces', 'getWs'), imp('@/data/seed/workspace', 'default'), imp('@/lib/kpi', 'computeKpis')])).toEqual([
      'f.tsx: useMe from @/hooks',
      'f.tsx: getWs from @/store/workspaces',
      'f.tsx: default from @/data/seed/workspace',
      'f.tsx: computeKpis from @/lib/kpi',
    ]);
  });
});
