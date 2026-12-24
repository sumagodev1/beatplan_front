/**
 * Phase 11 W1: until B4a delivers `kpi-fix.json`, the mock invents no figures. It answers in the contract's shape
 * (§8.2a, §8.2b) that every figure is still being prepared, so a screen shows "—" with the reason, never a 0.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ApiError, createHttpClient, createMockServer } from '@/api';
import { seedPlatform } from '@/data/seed/platform';
import { usePlatform } from '@/store/platform';
import { useSession } from '@/store/session';
import { getWs } from '@/store/workspaces';
import { installRbacMock } from '@/features/rbac/mock';
import { installPlatformMock } from '@/features/platform/mock';
import { installHierarchyMock } from '@/features/hierarchy/mock';
import { installStudioMock } from '@/features/studio/mock';
import { installOrgCoreMock } from '@/features/orgcore/mock';
import { insightsApiFor } from './api';
import { kpiBreakdownSchema, kpiValuesSchema } from './answerSchemas';
import { installInsightsMock, mockKpiState, resetMockKpis } from './mock';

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
  });
  beforeEach(() => {
    resetMockKpis();
    caller = { tenantId: 'ten_nova', userId: admin };
  });

  it('every active KPI is still being prepared: no value, reason BUILDING, never 0', async () => {
    const a = await insightsApi.values({ codes: ['completed_visits', 'visit_adherence_pct'], period: { preset: 'LAST_WEEK' }, compare: 'PREVIOUS' });
    expect(kpiValuesSchema.safeParse(a).success).toBe(true);
    expect(a.items.map((i) => [i.code, i.value, i.reason])).toEqual([
      ['completed_visits', null, 'BUILDING'],
      ['visit_adherence_pct', null, 'BUILDING'],
    ]);
    expect(a.items.every((i) => i.previous === null && i.changePoints === undefined)).toBe(true);
    expect(a.period).toMatchObject({ kind: 'WEEK', running: false, closed: false, preset: 'LAST_WEEK' });
    expect(a.building!.from > a.period.to).toBe(true);
    expect(a.omitted).toEqual([]);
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

  it('breakdown: no rows yet, totals still being prepared', async () => {
    const b = await insightsApi.breakdown({ codes: ['completed_visits'], period: { preset: 'LAST_WEEK' }, by: 'PEOPLE' });
    expect(kpiBreakdownSchema.safeParse(b).success).toBe(true);
    expect(b.rows).toEqual([]);
    expect(b.totals.map((v) => v.reason)).toEqual(['BUILDING']);
    expect(b.pagination).toEqual({ page: 1, pageSize: 25, total: 0 });
  });

  it('filter options are not available yet, so a picker is left out rather than shown empty', async () => {
    const o = await insightsApi.filterOptions({ for: 'KPI', key: 'completed_visits', kind: 'EMPLOYEE' });
    expect(o).toEqual({ available: false, items: [], page: 1, hasMore: false });
  });
});
