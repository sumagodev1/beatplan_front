/**
 * Phase 11 §9 (v2.1): the eight menu entries of §13.B1 have routes from the start, gated by the same menu item (key,
 * permissions, module) as the server menu, and show "Not available yet" until their module lands; the release check
 * stays red while one is left.
 */
import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { EMP_NAV, MGR_NAV, ORG_NAV } from '@/app/nav';
import { routeGate } from '@/app/routeGate';
import { EMPLOYEE_ROUTES, MANAGER_ROUTES, ORG_ROUTES } from '@/app/screens';
import { SERVER_SEED } from '@/api/generated/rbac-seed';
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
type SeedNav = { key: string; route: string | null; permissionKeys: string[]; moduleKey: string | null };
const seedNav = SERVER_SEED.navigation as unknown as SeedNav[];

describe('§13.B1 menu entries without a screen yet', () => {
  it.each(NEW.map((n) => [`${n[0]}/${n[3]}`, n] as const))('%s: live route with its navKey; the built-in item gates like the server item', (_p, [base, routes, nav, path, key]) => {
    const route = routes.find((r) => r.path === path);
    expect(route).toMatchObject({ navKey: key, live: true });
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
    expect(routeGate('ORG', ORG_NAV.filter((g) => !g.items.some((i) => i.key === 'org-map')), '/org/map').closed).toBe(true);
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
  const run = (file: string) => spawnSync(process.execPath, [script], { encoding: 'utf8', env: { ...process.env, SCREENS_FILE: file } });
  it('is red while a route shows NotAvailableYet or an insights route is not live (as now)', () => {
    const res = run(resolve(__dirname, '../../app/screens.ts'));
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("ORG_ROUTES 'calendar' still shows NotAvailableYet");
    expect(res.stderr).toContain("MANAGER_ROUTES 'performance' is an insights route that is not live");
  });
  it('is green once every insights route is built and live', () => {
    const src = readFileSync(resolve(__dirname, '../../app/screens.ts'), 'utf8')
      .split('\n')
      .map((l) => (/\{\s*path:/.test(l) ? l.replace(/NotAvailableYet/g, 'Built').replace(/(navKey: '[^']*'|title: '[^']*')(?![^}]*live: true)/, '$1, live: true') : l))
      .join('\n');
    const dir = mkdtempSync(join(tmpdir(), 'check-release-'));
    const file = join(dir, 'screens.ts');
    writeFileSync(file, src);
    const res = run(file);
    expect(res.stderr).toBe('');
    expect(res.status).toBe(0);
  });
});
