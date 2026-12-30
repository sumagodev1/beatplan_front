/**
 * Phase 11 W1/W2: until B4a delivers `kpi-fix.json`, the mock invents no figures. The week before its today answers
 * §2.10's hand-calculated numbers (kpiFixture.ts); every other period says the figure is still being prepared, so a
 * screen shows "—" with the reason, never a 0. Contract v2.5 cases: SCOPE, PARTIAL, `hiddenPeople` on a value and on
 * the answer, `key.inactive`, one unknown row makes the total unknown, days after today, denominator 0.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ApiError, createHttpClient, createMockServer } from '@/api';
import { seedPlatform } from '@/data/seed/platform';
import { usePlatform } from '@/store/platform';
import { useSession } from '@/store/session';
import { getWs } from '@/store/workspaces';
import { addDays } from '@/lib/time';
import { authzOf, installRbacMock } from '@/features/rbac/mock';
import { mockTenantUsers } from '@/features/platform/mock';
import { mockPrimaryNodeOf, mockTreeNodes } from '@/features/hierarchy/mock';
import { REPORTING_TREE } from '@/features/hierarchy/schemas';
import { mockMasterValues } from '@/features/studio/mock';
import { installPlatformMock } from '@/features/platform/mock';
import { installHierarchyMock } from '@/features/hierarchy/mock';
import { installStudioMock } from '@/features/studio/mock';
import { installOrgCoreMock } from '@/features/orgcore/mock';
import { insightsApiFor } from './api';
import { kpiBreakdownSchema, kpiValuesSchema } from './answerSchemas';
import { installInsightsMock, mockKpiState, mockKpiViews, resetMockKpis } from './mock';

const server = createMockServer();
const client = createHttpClient({ baseUrl: '/api/v1', fetch: server.fetch, maxRetries: 0, defaultHeaders: { 'X-App-Platform': 'web' } });
const insightsApi = insightsApiFor(() => client);
let caller = { tenantId: 'ten_nova', userId: '' };
const auth = { tenantCaller: () => ({ ...caller, viaToken: false }) };
installRbacMock(server, auth, { persist: false });
installPlatformMock(server, { platformCaller: () => null, adminTenant: () => caller.tenantId }, { persist: false });
installHierarchyMock(server, auth, { persist: false });
installStudioMock(server, auth, { persist: false });
installOrgCoreMock(server, auth, { persist: false });
installInsightsMock(server, auth, { persist: false });
let admin = '';
let manager = '';

const err = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e as ApiError;
  }
  throw new Error('expected an error');
};

describe('figures mock (until kpi-fix.json)', () => {
  beforeAll(() => {
    usePlatform.setState(seedPlatform('SAMPLE'));
    useSession.setState({ tenantId: 'ten_nova' });
    admin = getWs('ten_nova').employees.find((e) => e.roleIds.includes('role_org_admin'))!.id;
    manager = getWs('ten_nova').employees.find((e) => authzOf('ten_nova', e.id).scopesByPermission['dashboard.team.view']?.dataScope === 'REPORTING_SUBTREE')!.id;
  });
  beforeEach(() => {
    resetMockKpis();
    caller = { tenantId: 'ten_nova', userId: admin };
  });

  it('a period other than the fixture week: every figure is still being prepared, never 0', async () => {
    const a = await insightsApi.values({ codes: ['completed_visits', 'visit_adherence_pct'], period: { preset: 'THIS_MONTH' }, compare: 'PREVIOUS' });
    expect(kpiValuesSchema.safeParse(a).success).toBe(true);
    expect(a.items.map((i) => [i.code, i.value, i.reason])).toEqual([
      ['completed_visits', null, 'BUILDING'],
      ['visit_adherence_pct', null, 'BUILDING'],
    ]);
    expect(a.items.every((i) => i.previous === null && i.changePoints === undefined)).toBe(true);
    expect(a.building!.from > a.period.to).toBe(true);
    expect(a.omitted).toEqual([]);
  });

  it('the fixture week, ORG scope: §2.10 for the organization (six figures and more), no hiddenPeople', async () => {
    const a = await insightsApi.values({
      codes: [
        'planned_visits',
        'completed_visits',
        'missed_visits',
        'pending_visits',
        'carry_forward_count',
        'visit_adherence_pct',
        'coverage_pct',
        'sales_value',
        'distance_travelled',
        'tracking_compliance_pct',
        'expense_per_visit',
        'attendance_pct',
      ],
      subject: { kind: 'ORG' },
      period: { preset: 'LAST_WEEK' },
    });
    expect(kpiValuesSchema.safeParse(a).success).toBe(true);
    expect(a.period).toMatchObject({ kind: 'WEEK', running: false, closed: false, preset: 'LAST_WEEK' });
    expect(Object.fromEntries(a.items.map((i) => [i.code, i.value]))).toEqual({
      planned_visits: '23.00',
      completed_visits: '17.00',
      missed_visits: '5.00',
      pending_visits: '3.00',
      carry_forward_count: '2.00',
      visit_adherence_pct: '60.87',
      coverage_pct: '64.71',
      sales_value: '4200.75',
      distance_travelled: '91.63',
      tracking_compliance_pct: '76.42',
      expense_per_visit: '57.09',
      attendance_pct: '73.33',
    });
    expect(a.items.find((i) => i.code === 'visit_adherence_pct')).toMatchObject({ numerator: '14.00', denominator: '23.00' });
    expect(a.hiddenPeople).toBeUndefined();
    expect(a.items.some((i) => i.hiddenPeople)).toBe(false);
  });

  it('ME is A (§2.10a); a target of 0 has no achievement (NO_BASE) but a gap', async () => {
    const a = await insightsApi.values({
      codes: ['visit_adherence_pct', 'distance_travelled', 'target_achievement_pct', 'gap'],
      subject: { kind: 'ME' },
      period: { preset: 'LAST_WEEK' },
      targetType: 'SALES',
    });
    expect(a.items.map((i) => [i.code, i.value])).toEqual([
      ['visit_adherence_pct', '66.67'],
      ['distance_travelled', '40.00'],
      ['target_achievement_pct', '75.02'],
      ['gap', '799.25'],
    ]);
    const users = mockTenantUsers('ten_nova')
      .filter((u) => u.id !== admin)
      .sort((x, y) => x.name.localeCompare(y.name));
    const c = users.find((u) => u.status !== 'ACTIVE') ?? users.filter((u) => u.status === 'ACTIVE')[2];
    const t = await insightsApi.values({ codes: ['target_achievement_pct', 'gap'], subject: { kind: 'USER', id: c.id }, period: { preset: 'LAST_WEEK' }, targetType: 'SALES' });
    expect(t.items.map((i) => [i.value, i.reason ?? null])).toEqual([
      [null, 'NO_BASE'],
      ['-800.00', null],
    ]);
    const e = await err(insightsApi.values({ codes: ['gap'], period: { preset: 'LAST_WEEK' } }));
    expect(e.details).toEqual([{ path: 'targetType', code: 'REQUIRED', params: { code: 'gap' } }]);
  });

  it('Manager of North: full figures except GPS ones, which count only the people open today (§2.8b)', async () => {
    caller = { tenantId: 'ten_nova', userId: manager };
    const a = await insightsApi.values({ codes: ['completed_visits', 'distance_travelled', 'tracking_compliance_pct'], subject: { kind: 'NODE', id: 'any' }, period: { preset: 'LAST_WEEK' } });
    expect(a.items.map((i) => [i.code, i.value, i.hiddenPeople ?? false])).toEqual([
      ['completed_visits', '14.00', false],
      ['distance_travelled', '66.50', true],
      ['tracking_compliance_pct', '84.38', true],
    ]);
    expect(a.hiddenPeople).toBe(true);
    expect((await err(insightsApi.values({ codes: ['completed_visits'], subject: { kind: 'ORG' }, period: { preset: 'LAST_WEEK' } }))).status).toBe(404);
  });

  it('P11-C40: without a subject the server chooses it — the organization, the node the manager is placed in (named), else the caller', async () => {
    const codes = ['completed_visits'];
    caller = { tenantId: 'ten_nova', userId: admin };
    expect((await insightsApi.values({ codes, period: { preset: 'LAST_WEEK' } })).subject).toEqual({ kind: 'ORG' });
    caller = { tenantId: 'ten_nova', userId: manager };
    const mine = await insightsApi.values({ codes, period: { preset: 'LAST_WEEK' } });
    const node = mockTreeNodes('ten_nova', REPORTING_TREE).find((n) => n.id === mockPrimaryNodeOf('ten_nova', manager, REPORTING_TREE, mockKpiViews('ten_nova').today))!;
    expect(mine.subject).toEqual({ kind: 'NODE', id: node.id, code: node.code, name: node.name });
    expect(mine.items[0].value).toBe('14.00');
    // no surface key: own figures only (they need none), the answer names the person
    const own = getWs('ten_nova').employees.find(
      (e) => e.status === 'ACTIVE' && !['dashboard.org.view', 'dashboard.team.view', 'report.standard.view'].some((k) => authzOf('ten_nova', e.id).permissions.includes(k)),
    )!;
    caller = { tenantId: 'ten_nova', userId: own.id };
    expect((await insightsApi.values({ codes, period: { preset: 'LAST_WEEK' } })).subject).toMatchObject({
      kind: 'ME',
      id: own.id,
      name: mockTenantUsers('ten_nova').find((u) => u.id === own.id)!.name,
    });
    expect((await err(insightsApi.values({ codes, subject: { kind: 'ORG' }, period: { preset: 'LAST_WEEK' } }))).status).toBe(403);
    // a person as subject has no rows of people: the server refuses `by`
    const e = await err(insightsApi.breakdown({ codes, period: { preset: 'LAST_WEEK' }, by: 'PEOPLE' }));
    expect([e.code, (e.details as { path: string }[])[0].path]).toEqual(['VALIDATION_FAILED', 'by']);
  });

  it('breakdown sort (ranking): by a KPI’s value, best first, rows without a value last; by name; unknown code refused', async () => {
    caller = { tenantId: 'ten_nova', userId: admin };
    const by = async (dir: 'ASC' | 'DESC') =>
      (
        await insightsApi.breakdown({
          codes: ['visit_adherence_pct'],
          subject: { kind: 'ORG' },
          period: { preset: 'LAST_WEEK' },
          by: 'PEOPLE',
          sort: { by: 'VALUE', code: 'visit_adherence_pct', dir },
        })
      ).rows.map((r) => r.values[0].value);
    const desc = await by('DESC');
    const asc = await by('ASC');
    const known = (l: (string | null)[]) => l.filter((v): v is string => v !== null).map((v) => +v);
    expect(known(desc)).toEqual([...known(desc)].sort((x, y) => y - x));
    expect(known(asc)).toEqual([...known(asc)].sort((x, y) => x - y));
    for (const l of [desc, asc]) expect(l.slice(l.findIndex((v) => v === null) < 0 ? l.length : l.findIndex((v) => v === null)).every((v) => v === null)).toBe(true);
    const named = await insightsApi.breakdown({ codes: ['completed_visits'], subject: { kind: 'ORG' }, period: { preset: 'LAST_WEEK' }, by: 'PEOPLE', sort: { by: 'NAME', dir: 'DESC' } });
    const names = named.rows.map((r) => (r.key.kind === 'DAY' ? '' : r.key.name));
    expect(names).toEqual([...names].sort((x, y) => y.localeCompare(x)));
    const e = await err(
      insightsApi.breakdown({ codes: ['completed_visits'], subject: { kind: 'ORG' }, period: { preset: 'LAST_WEEK' }, by: 'PEOPLE', sort: { by: 'VALUE', code: 'sales_value', dir: 'DESC' } }),
    );
    expect(e.code).toBe('VALIDATION_FAILED');
  });

  it('§8.2a trend: days after today have no point; a breakdown by DAY has every day of the period', async () => {
    caller = { tenantId: 'ten_nova', userId: admin };
    const today = mockKpiViews('ten_nova').today;
    const a = await insightsApi.values({ codes: ['planned_visits'], subject: { kind: 'ORG' }, period: { from: today, to: addDays(today, 6) }, bucket: 'DAY' });
    expect(a.items[0].trend!.map((p) => p.from)).toEqual([today]);
    const b = await insightsApi.breakdown({ codes: ['planned_visits'], subject: { kind: 'ORG' }, period: { from: today, to: addDays(today, 6) }, by: 'DAY' });
    expect(b.rows).toHaveLength(7);
  });

  it('a day on which only people the caller can’t see moved: SCOPE, never 0', async () => {
    caller = { tenantId: 'ten_nova', userId: manager };
    const a = await insightsApi.values({ codes: ['distance_travelled'], subject: { kind: 'NODE', id: 'any' }, period: { preset: 'LAST_WEEK' }, bucket: 'DAY' });
    const trend = a.items[0].trend!;
    expect(trend.map((p) => p.value ?? p.reason)).toEqual(['22.85', 'SCOPE', '21.50', '9.75', '8.10', '4.31', '0.00']);
    expect(a.items[0].hiddenPeople).toBe(true);
  });

  it('a node target measured by distance, with people left out: PARTIAL with actual and target, no achievement', async () => {
    // an organization that measures a target type by distance (P11-C55)
    if (!mockMasterValues('ten_nova', 'target_type').some((v) => v.code === 'DISTANCE'))
      await client.post(
        '/admin/masters/target_type/values',
        { code: 'DISTANCE', labels: { en: 'Distance' }, metadata: { kpiKey: 'distance_travelled', unit: 'DISTANCE' }, reason: 'test' },
        { idempotencyKey: 'tt-distance' },
      );
    caller = { tenantId: 'ten_nova', userId: manager };
    const a = await insightsApi.values({ codes: ['target_achievement_pct', 'gap'], subject: { kind: 'NODE', id: 'any' }, period: { preset: 'LAST_WEEK' }, targetType: 'DISTANCE' });
    for (const i of a.items) expect(i).toMatchObject({ value: null, reason: 'PARTIAL', numerator: '66.50', denominator: '100.00', hiddenPeople: true });
    expect(a.items.every((i) => i.level === undefined)).toBe(true);
    caller = { tenantId: 'ten_nova', userId: admin };
    const o = await insightsApi.values({ codes: ['target_achievement_pct'], subject: { kind: 'NODE', id: 'any' }, period: { preset: 'LAST_WEEK' }, targetType: 'DISTANCE' });
    expect(o.items[0]).toMatchObject({ value: '86.50', numerator: '86.50', denominator: '100.00' });
  });

  it('a KPI switched off is omitted INACTIVE; an unknown code is refused', async () => {
    mockKpiState('ten_nova').find((k) => k.code === 'completed_visits')!.active = false;
    const a = await insightsApi.values({ codes: ['completed_visits', 'planned_visits'], period: { preset: 'THIS_WEEK' } });
    expect(a.items.map((i) => i.code)).toEqual(['planned_visits']);
    expect(a.omitted).toEqual([{ code: 'completed_visits', reason: 'INACTIVE' }]);
    expect((await err(insightsApi.values({ codes: ['nope'], period: { preset: 'THIS_WEEK' } }))).code).toBe('UNKNOWN_KPI');
  });

  it('a trend by day is refused for a KPI with period measures', async () => {
    const e = await err(insightsApi.values({ codes: ['coverage_pct'], period: { preset: 'THIS_MONTH' }, bucket: 'DAY' }));
    expect(e.code).toBe('VALIDATION_FAILED');
    expect(e.details).toEqual([{ path: 'bucket', code: 'NOT_ALLOWED' }]);
  });

  it('unknown fields are refused (the server objects are strict)', async () => {
    const e = await err(insightsApi.values({ codes: ['planned_visits'], period: { preset: 'THIS_WEEK' }, extra: 1 } as never));
    expect(e.code).toBe('VALIDATION_FAILED');
  });

  it('breakdown, another period: no rows, totals still being prepared; by day, a day after today has no value', async () => {
    const b = await insightsApi.breakdown({ codes: ['completed_visits'], period: { preset: 'THIS_MONTH' }, by: 'PEOPLE' });
    expect(kpiBreakdownSchema.safeParse(b).success).toBe(true);
    expect(b.rows).toEqual([]);
    expect(b.totals.map((v) => v.reason)).toEqual(['BUILDING']);
    const d = await insightsApi.breakdown({ codes: ['visit_adherence_pct'], period: { preset: 'THIS_MONTH' }, by: 'DAY', subject: { kind: 'ORG' } });
    const today = mockKpiViews('ten_nova').today;
    const reasons = d.rows.map((r) => [r.key.kind === 'DAY' && r.key.date > today, r.values[0].reason]);
    expect(reasons.every(([after, reason]) => reason === (after ? 'NO_BASE' : 'BUILDING'))).toBe(true);
    expect(d.totals[0].reason).toBe('BUILDING');
  });

  it('people of the organization: rows add up to the total; an account that is not active is marked', async () => {
    const b = await insightsApi.breakdown({ codes: ['completed_visits', 'visit_adherence_pct', 'distance_travelled'], subject: { kind: 'ORG' }, period: { preset: 'LAST_WEEK' }, by: 'PEOPLE' });
    expect(kpiBreakdownSchema.safeParse(b).success).toBe(true);
    expect(b.rows.map((r) => r.values.map((v) => v.value))).toEqual([
      ['8.00', '66.67', '40.00'],
      ['3.00', '50.00', '26.50'],
      ['6.00', '62.50', '25.13'],
    ]);
    expect(b.totals.map((v) => v.value)).toEqual(['17.00', '60.87', '91.63']);
    const c = b.rows[2].key;
    const status = mockTenantUsers('ten_nova').find((u) => c.kind === 'USER' && u.id === c.id)!.status;
    expect(c.kind === 'USER' && c.inactive).toBe(status !== 'ACTIVE' ? true : undefined);
    expect(b.hiddenPeople).toBeUndefined();
  });

  it('people of North as its manager: A and B; the list total is theirs; hiddenPeople on the answer and the GPS total', async () => {
    caller = { tenantId: 'ten_nova', userId: manager };
    const b = await insightsApi.breakdown({ codes: ['completed_visits', 'distance_travelled'], subject: { kind: 'NODE', id: 'any' }, period: { preset: 'LAST_WEEK' }, by: 'PEOPLE' });
    expect(b.rows.map((r) => r.values.map((v) => v.value))).toEqual([
      ['8.00', '40.00'],
      ['3.00', '26.50'],
    ]);
    expect(b.totals.map((v) => [v.value, v.hiddenPeople ?? false])).toEqual([
      ['11.00', false],
      ['66.50', true],
    ]);
    expect(b.hiddenPeople).toBe(true);
  });

  it('days of the fixture week: one unknown day makes the total unknown; distance has its days', async () => {
    const b = await insightsApi.breakdown({ codes: ['completed_visits', 'distance_travelled'], subject: { kind: 'ORG' }, period: { preset: 'LAST_WEEK' }, by: 'DAY' });
    expect(b.rows).toHaveLength(7);
    expect(b.rows.every((r) => r.values[0].reason === 'BUILDING')).toBe(true);
    expect(b.totals.map((v) => v.value ?? v.reason)).toEqual(['BUILDING', '91.63']);
  });

  it('§8.2b options (ORG scope): nodes in tree order with the path above, people by name, a search, ids of a choice', async () => {
    const key = 'completed_visits,visit_adherence_pct';
    const nodes = await insightsApi.filterOptions({ for: 'KPI', key, kind: 'NODE', pageSize: 50 });
    expect(nodes.available).toBe(true);
    const tree = mockTreeNodes('ten_nova', REPORTING_TREE).filter((n) => n.status === 'ACTIVE');
    expect(nodes.items).toHaveLength(Math.min(50, tree.length));
    const top = nodes.items[0];
    expect(tree.find((n) => n.id === top.id)!.parentId).toBeNull();
    expect(top.path).toBeUndefined();
    const child = nodes.items.find((o) => tree.find((n) => n.id === o.id)!.parentId === top.id);
    if (child) expect(child.path).toBe(top.name);
    const people = await insightsApi.filterOptions({ for: 'KPI', key, kind: 'EMPLOYEE', pageSize: 50 });
    const names = people.items.map((o) => o.name);
    expect(names).toEqual([...names].sort((x, y) => x.localeCompare(y)));
    expect(people.items.every((o) => !('phone' in o) && !('email' in o))).toBe(true);
    const one = people.items[0];
    const found = await insightsApi.filterOptions({ for: 'KPI', key, kind: 'EMPLOYEE', q: one.name.slice(0, 4) });
    expect(found.items.map((o) => o.id)).toContain(one.id);
    const chosen = await insightsApi.filterOptions({ for: 'KPI', key, kind: 'EMPLOYEE', ids: [one.id, '00000000-0000-4000-8000-000000000000'] });
    expect(chosen.items.map((o) => o.id)).toEqual([one.id]);
    // a customer is no filter of a figure
    expect(await insightsApi.filterOptions({ for: 'KPI', key, kind: 'CUSTOMER' })).toEqual({ available: false, items: [], page: 1, hasMore: false });
  });

  it('§8.2b refusals: unknown figure, a screen without filters yet (DATASET), no figure key (403), people who left without ORG scope', async () => {
    expect((await err(insightsApi.filterOptions({ for: 'KPI', key: 'nope', kind: 'NODE' }))).details).toEqual([{ path: 'key', code: 'UNKNOWN_KPI', params: { code: 'nope' } }]);
    expect((await err(insightsApi.filterOptions({ for: 'DATASET', kind: 'NODE' }))).details).toEqual([{ path: 'for', code: 'NOT_ALLOWED' }]);
    caller = { tenantId: 'ten_nova', userId: manager };
    expect((await err(insightsApi.filterOptions({ for: 'KPI', key: 'completed_visits', kind: 'EMPLOYEE', includeInactive: true }))).details).toEqual([
      { path: 'includeInactive', code: 'NOT_ALLOWED' },
    ]);
    const nobody = mockTenantUsers('ten_nova').find((u) => !['dashboard.org.view', 'dashboard.team.view', 'report.standard.view'].some((k) => authzOf('ten_nova', u.id).permissions.includes(k)));
    if (nobody) {
      caller = { tenantId: 'ten_nova', userId: nobody.id };
      expect((await err(insightsApi.filterOptions({ for: 'KPI', key: 'completed_visits', kind: 'EMPLOYEE' }))).code).toBe('FORBIDDEN');
    }
  });

  it('a manager is offered their subtree only, its top without a path; an option is exactly what the figures accept', async () => {
    caller = { tenantId: 'ten_nova', userId: manager };
    const home = mockPrimaryNodeOf('ten_nova', manager, REPORTING_TREE, mockKpiViews('ten_nova').today)!;
    const nodes = await insightsApi.filterOptions({ for: 'KPI', key: 'completed_visits', kind: 'NODE', pageSize: 50 });
    expect(nodes.items[0]).toMatchObject({ id: home });
    expect(nodes.items[0].path).toBeUndefined();
    const outside = mockTreeNodes('ten_nova', REPORTING_TREE).find((n) => !nodes.items.some((o) => o.id === n.id));
    for (const o of nodes.items.slice(0, 3)) await insightsApi.values({ codes: ['completed_visits'], period: { preset: 'LAST_WEEK' }, filters: { nodeId: o.id } });
    if (outside) expect((await err(insightsApi.values({ codes: ['completed_visits'], period: { preset: 'LAST_WEEK' }, filters: { nodeId: outside.id } }))).code).toBe('NOT_FOUND');
  });

  it('filters: never on a person’s figures; a person of the organization filtered = that person’s figures', async () => {
    const e = await err(insightsApi.values({ codes: ['completed_visits'], subject: { kind: 'ME' }, period: { preset: 'LAST_WEEK' }, filters: { nodeId: 'x' } }));
    expect(e.details).toEqual([{ path: 'filters.nodeId', code: 'NOT_ALLOWED' }]);
    const people = await insightsApi.breakdown({ codes: ['completed_visits', 'visit_adherence_pct'], subject: { kind: 'ORG' }, period: { preset: 'LAST_WEEK' }, by: 'PEOPLE' });
    const a = people.rows[0];
    const one = await insightsApi.values({
      codes: ['completed_visits', 'visit_adherence_pct'],
      subject: { kind: 'ORG' },
      period: { preset: 'LAST_WEEK' },
      filters: { userId: a.key.kind === 'USER' ? a.key.id : '' },
    });
    expect(one.items.map((v) => v.value)).toEqual(a.values.map((v) => v.value));
    const list = await insightsApi.breakdown({
      codes: ['completed_visits'],
      subject: { kind: 'ORG' },
      period: { preset: 'LAST_WEEK' },
      by: 'PEOPLE',
      filters: { userId: a.key.kind === 'USER' ? a.key.id : '' },
    });
    expect(list.rows.map((r) => r.key)).toEqual([a.key]);
    expect((await err(insightsApi.values({ codes: ['completed_visits'], period: { preset: 'LAST_WEEK' }, filters: { userId: '00000000-0000-4000-8000-000000000000' } }))).code).toBe('NOT_FOUND');
  });

  it.each([
    ['DAY', '2026-07-01', '2026-09-30', 92],
    ['MONTH', '2025-10-01', '2026-10-01', 366],
  ] as const)('trend %s from %s to %s (%i days, the most the server takes) is answered; one day more is OUT_OF_RANGE on bucket', async (bucket, from, to, _days) => {
    const a = await insightsApi.values({ codes: ['completed_visits'], subject: { kind: 'ORG' }, period: { from, to }, bucket });
    expect(a.items[0].trend!.length).toBeGreaterThan(0);
    const over = await err(insightsApi.values({ codes: ['completed_visits'], subject: { kind: 'ORG' }, period: { from: addDays(from, -1), to }, bucket }));
    expect(over.code).toBe('VALIDATION_FAILED');
  });
});
