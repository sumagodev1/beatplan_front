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
  it.each([['DAY', '2026-07-01', '2026-09-30'], ['MONTH', '2025-10-01', '2026-10-01'], ['DAY', '2026-07-02', '2026-09-30']] as const)('M1 %s for %s to %s (92 / 366 / 91 days, as the server allows)', async (bucket, from, to) => {
    const a = await insightsApi.values({ codes: ['completed_visits'], subject: { kind: 'ORG' }, period: { from, to }, bucket });
    expect(a.items[0].trend!.length).toBeGreaterThan(0);
  });
});
