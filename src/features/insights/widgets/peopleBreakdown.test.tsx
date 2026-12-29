/** Phase 11 W2 (contract v2.5 §2.8a, §2.8b): the people of a node with the server's total, from the figures mock. */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { createHttpClient, createMockServer } from '@/api';
import { seedPlatform } from '@/data/seed/platform';
import { usePlatform } from '@/store/platform';
import { useSession } from '@/store/session';
import { getWs } from '@/store/workspaces';
import { authzOf, installRbacMock } from '@/features/rbac/mock';
import { installPlatformMock, mockTenantUsers } from '@/features/platform/mock';
import { installHierarchyMock } from '@/features/hierarchy/mock';
import { installStudioMock } from '@/features/studio/mock';
import { installOrgCoreMock } from '@/features/orgcore/mock';
import { insightsApiFor } from '../api';
import { installInsightsMock, resetMockKpis } from '../mock';
import { PeopleBreakdown } from './PeopleBreakdown';
import type { KpiSubject } from '../types';

const server = createMockServer();
const client = createHttpClient({ baseUrl: '/api/v1', fetch: server.fetch, maxRetries: 0, defaultHeaders: { 'X-App-Platform': 'web' } });
const api = insightsApiFor(() => client);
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

const CODES = ['completed_visits', 'visit_adherence_pct', 'distance_travelled'];
const show = (subject: KpiSubject, by: 'PEOPLE' | 'DAY' = 'PEOPLE') =>
  render(<PeopleBreakdown testId="bd" title="People" codes={CODES} subject={subject} period={{ preset: 'LAST_WEEK' }} by={by} fetchBreakdown={api.breakdown} />);

describe('PeopleBreakdown', () => {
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

  it('the organization: three people, the server’s total, the fixed sentence; no hidden-people sentence', async () => {
    show({ kind: 'ORG' });
    expect(await screen.findAllByTestId('bd-row')).toHaveLength(3);
    expect(screen.getByTestId('bd-total-completed_visits')).toHaveTextContent('17');
    expect(screen.getByTestId('bd-total-visit_adherence_pct')).toHaveTextContent('60.9%');
    expect(screen.getByTestId('bd-outside')).toHaveTextContent('Work outside these rows is in the figure above, not in this total.');
    expect(screen.queryByTestId('bd-hidden')).toBeNull();
    const users = mockTenantUsers('ten_nova').filter((u) => u.id !== admin);
    if (users.some((u) => u.status !== 'ACTIVE')) expect(within(screen.getAllByTestId('bd-row')[2]).getByTestId('bd-inactive')).toHaveTextContent('Account not active');
  });

  it('the manager of North: two people; the GPS total says who is left out; the list sentence because other totals include them', async () => {
    caller = { tenantId: 'ten_nova', userId: manager };
    show({ kind: 'NODE', id: 'any' });
    expect(await screen.findAllByTestId('bd-row')).toHaveLength(2);
    expect(screen.getByTestId('bd-total-completed_visits')).toHaveTextContent('11');
    expect(screen.getByTestId('bd-total-distance_travelled')).toHaveTextContent('Without people you can’t see here');
    expect(screen.getByTestId('bd-total-completed_visits')).not.toHaveTextContent('Without people');
    expect(screen.getByTestId('bd-hidden')).toHaveTextContent('Work of people who left your team is in the team figure but not in this list');
  });

  it('days: an unknown day makes the total unknown ("—" with the reason, never 0); a day only hidden people moved: SCOPE', async () => {
    caller = { tenantId: 'ten_nova', userId: manager };
    show({ kind: 'NODE', id: 'any' }, 'DAY');
    expect(await screen.findAllByTestId('bd-row')).toHaveLength(7);
    const total = screen.getByTestId('bd-total-completed_visits');
    expect(total).toHaveAttribute('data-state', 'BUILDING');
    expect(total).toHaveTextContent('—');
    expect(total).not.toHaveTextContent(/\b0\b/);
    const tuesday = screen.getByTestId('bd-cell-1-distance_travelled');
    expect(tuesday).toHaveAttribute('data-state', 'SCOPE');
    expect(tuesday).toHaveTextContent('Only people you can’t see here had a value');
    expect(screen.queryByTestId('bd-outside')).toBeNull();
  });
});
