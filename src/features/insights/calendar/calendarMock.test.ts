/**
 * Phase 11 W7: the calendar and map mock answers B9's shapes by B9's rules — counts and items from the
 * same records, days after today NO_BASE (except planned visits and tasks), layers without a key omitted, ids outside
 * the scope 404, the days off named by whose calendar they are, a completed visit never at a check-in the caller may not see.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ApiError, createHttpClient, createMockServer } from '@/api';
import { seedPlatform } from '@/data/seed/platform';
import { usePlatform } from '@/store/platform';
import { useSession } from '@/store/session';
import { getWs } from '@/store/workspaces';
import { addDays } from '@/lib/time';
import { authzOf, installRbacMock } from '@/features/rbac/mock';
import { installPlatformMock, mockTenantUsers } from '@/features/platform/mock';
import { installHierarchyMock, mockPrimaryNodeOf } from '@/features/hierarchy/mock';
import { REPORTING_TREE } from '@/features/hierarchy/schemas';
import { installStudioMock } from '@/features/studio/mock';
import { installOrgCoreMock } from '@/features/orgcore/mock';
import { installFieldworkMock, mockFieldRecords } from '@/features/fieldwork/mock';
import { installInsightsMock, mockKpiViews } from '../mock';
import { insightsApiFor } from '../api';
import { calendarApiFor } from './api';

const server = createMockServer();
const client = createHttpClient({ baseUrl: '/api/v1', fetch: server.fetch, maxRetries: 0, defaultHeaders: { 'X-App-Platform': 'web' } });
const api = calendarApiFor(() => client);
const insights = insightsApiFor(() => client);
let caller = { tenantId: 'ten_nova', userId: '' };
const auth = { tenantCaller: () => ({ ...caller, viaToken: false }) };
installRbacMock(server, auth, { persist: false });
installPlatformMock(server, { platformCaller: () => null, adminTenant: () => caller.tenantId }, { persist: false });
installHierarchyMock(server, auth, { persist: false });
installStudioMock(server, auth, { persist: false });
installOrgCoreMock(server, auth, { persist: false });
installFieldworkMock(server, auth, { persist: false });
installInsightsMock(server, auth, { persist: false });

const err = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e as ApiError;
  }
  throw new Error('expected an error');
};

let admin = '';
let manager = '';
let today = '';

describe('calendar and map mock (B9 shapes)', () => {
  beforeAll(() => {
    usePlatform.setState(seedPlatform('SAMPLE'));
    useSession.setState({ tenantId: 'ten_nova' });
    admin = getWs('ten_nova').employees.find((e) => e.roleIds.includes('role_org_admin'))!.id;
    manager = getWs('ten_nova').employees.find((e) => authzOf('ten_nova', e.id).scopesByPermission['dashboard.team.view']?.dataScope === 'REPORTING_SUBTREE')!.id;
    today = mockKpiViews('ten_nova').today;
  });
  beforeEach(() => {
    caller = { tenantId: 'ten_nova', userId: admin };
  });

  it('a person: counts and items from the same records, decimals, days after today NO_BASE except planned and tasks', async () => {
    // the last day with visits: on a Sunday the sample organization has none today
    const visit = mockFieldRecords('ten_nova')
      .visits.filter((v) => v.date <= today && v.status !== 'CANCELLED')
      .reduce((a, b) => (b.date > a.date ? b : a));
    const a = await api.calendar({ from: addDays(today, -6), to: addDays(today, 3), userId: visit.userId });
    expect(a.subject).toMatchObject({ kind: 'USER', id: visit.userId });
    expect(a.calendarBasis).toBe('PERSON');
    expect(a.mixed).toBe(false);
    expect(a.days).toHaveLength(10);
    const day = a.days.find((d) => d.date === visit.date)!;
    expect(day.cells.some((x) => Number(x.count) > 0)).toBe(true);
    for (const cell of day.cells) if (cell.count !== null) expect(cell.items!.length + (cell.more ?? 0)).toBe(Number(cell.count));
    const later = a.days.at(-1)!;
    expect(later.cells.filter((x) => x.reason === 'NO_BASE').map((x) => x.layer)).toEqual(['completed_visits', 'pending_visits', 'leave', 'attendance']);
    expect(later.cells.find((x) => x.layer === 'planned_visits')!.count).not.toBeNull();
    expect(a.days.flatMap((d) => d.cells).every((x) => x.count === null || /^\d+(\.\d+)?$/.test(x.count))).toBe(true);
  });

  it('my own calendar needs no key; a node: people counted, no items, the organization’s standard days off', async () => {
    const mine = await api.calendar({ from: today, to: today, mine: true });
    expect(mine.subject.kind).toBe('ME');
    caller = { tenantId: 'ten_nova', userId: manager };
    const node = mockPrimaryNodeOf('ten_nova', manager, REPORTING_TREE, today)!;
    const n = await api.calendar({ from: addDays(today, -2), to: today, nodeId: node });
    expect(n.subject).toMatchObject({ kind: 'NODE', id: node });
    expect(n.calendarBasis).toBe('ORG_DEFAULT');
    expect(n.days.flatMap((d) => d.cells).every((x) => x.items === undefined)).toBe(true);
    const day = await api.day({ date: today, nodeId: node, layer: 'completed_visits' });
    expect(day.node.id).toBe(node);
    const sum = day.rows.reduce((s, r) => s + Number(r.count), 0);
    expect(String(sum)).toBe(day.total.count);
    expect(day.total.count).toBe(n.days.at(-1)!.cells.find((x) => x.layer === 'completed_visits')!.count);
  });

  it('refusals: one subject only, 42 days at most, an id outside the scope 404, an unknown layer 400', async () => {
    expect((await err(api.calendar({ from: today, to: today, mine: true, userId: admin }))).code).toBe('VALIDATION_FAILED');
    expect((await err(api.calendar({ from: addDays(today, -42), to: today }))).details).toEqual([{ path: 'to', code: 'OUT_OF_RANGE', params: { max: 42 } }]);
    caller = { tenantId: 'ten_nova', userId: manager };
    const options = await insights.filterOptions({ for: 'CALENDAR', kind: 'EMPLOYEE', pageSize: 50 });
    const outside = mockTenantUsers('ten_nova').find((u) => u.id !== manager && !options.items.some((o) => o.id === u.id));
    if (outside) expect((await err(api.calendar({ from: today, to: today, userId: outside.id }))).code).toBe('NOT_FOUND');
    const e = await err(client.get('/insights/calendar', { query: { from: today, to: today, layers: 'nope' } }));
    expect(e.details).toEqual([{ path: 'layers', code: 'NOT_IN_LIST', params: { value: 'nope' } }]);
  });

  it('a layer without its key is omitted, never a 403', async () => {
    const someone = mockTenantUsers('ten_nova').find((u) => !authzOf('ten_nova', u.id).permissions.includes('task.record.view') && authzOf('ten_nova', u.id).permissions.includes('att.record.view'));
    if (!someone) return;
    caller = { tenantId: 'ten_nova', userId: someone.id };
    const options = await insights.filterOptions({ for: 'CALENDAR', kind: 'EMPLOYEE', pageSize: 50 });
    const other = options.items.find((o) => o.id !== someone.id);
    if (!other) return;
    const a = await api.calendar({ from: today, to: today, userId: other.id });
    expect(a.omitted).toContainEqual({ layer: 'tasks', reason: 'PERMISSION' });
    expect(a.layers).not.toContain('tasks');
  });

  it('map: a completed visit of another person is at its check-in only where the timeline may be seen; else at the customer', async () => {
    const a = await api.map({ layers: ['visits_completed', 'customers'], date: today });
    expect(a.layers.map((l) => l.layer)).toEqual(['customers', 'visits_completed']);
    const pts = a.layers.find((l) => l.layer === 'visits_completed')!.points ?? [];
    const gpsOrg = authzOf('ten_nova', admin).scopesByPermission['gps.timeline.view']?.dataScope === 'ORG';
    if (gpsOrg) expect(pts.filter((p) => p.at === 'CUSTOMER').every((p) => mockFieldRecords('ten_nova').visits.find((v) => v.id === p.id)!.lat === null)).toBe(true);
    const someone = mockTenantUsers('ten_nova').find(
      (u) => authzOf('ten_nova', u.id).permissions.includes('visit.record.view') && !authzOf('ten_nova', u.id).permissions.includes('gps.timeline.view'),
    );
    if (someone) {
      caller = { tenantId: 'ten_nova', userId: someone.id };
      const b = await api.map({ layers: ['visits_completed'], date: today });
      const theirs = (b.layers[0]?.points ?? []).filter((p) => mockFieldRecords('ten_nova').visits.find((v) => v.id === p.id)!.userId !== someone.id);
      expect(theirs.every((p) => p.at === 'CUSTOMER')).toBe(true);
    }
  });

  it('map: bbox narrows the points; a layer without its key is omitted', async () => {
    const all = await api.map({ layers: ['customers'] });
    const pts = all.layers[0].points!;
    expect(pts.length).toBeGreaterThan(0);
    const p = pts[0];
    const small = await api.map({ layers: ['customers'], bbox: [p.lng - 0.0001, p.lat - 0.0001, p.lng + 0.0001, p.lat + 0.0001] });
    expect(small.layers[0].points!.map((x) => x.id)).toContain(p.id);
    expect(small.layers[0].total).toBeLessThanOrEqual(all.layers[0].total);
    const someone = mockTenantUsers('ten_nova').find((u) => !authzOf('ten_nova', u.id).permissions.includes('geofence.record.view'));
    if (someone) {
      caller = { tenantId: 'ten_nova', userId: someone.id };
      const b = await api.map({ layers: ['geofences'] });
      expect(b.omitted).toEqual([{ layer: 'geofences', reason: 'PERMISSION' }]);
      expect(b.layers).toEqual([]);
    }
  });

  it('a territory is a subject too (B9 PLACE_KINDS): offered for CALENDAR and MAP, its calendar names it; ids that are not ids are 400', async () => {
    const territory = await insights.filterOptions({ for: 'CALENDAR', kind: 'TERRITORY_NODE', pageSize: 1 });
    expect(territory.available).toBe(true);
    const node = territory.items[0]!;
    const a = await api.calendar({ from: addDays(today, -3), to: today, nodeId: node.id, layers: ['completed_visits'] });
    expect(a.subject).toMatchObject({ kind: 'NODE', id: node.id, name: node.name });
    expect((await api.map({ layers: ['customers'], nodeId: node.id })).layers[0]?.layer).toBe('customers');
    expect((await insights.filterOptions({ for: 'MAP', kind: 'TERRITORY_NODE', pageSize: 1 })).available).toBe(true);
    const bad = await err(api.calendar({ from: today, to: today, nodeId: 'abc' }));
    expect(bad.code).toBe('VALIDATION_FAILED');
    expect((await err(api.map({ userId: 'abc' }))).code).toBe('VALIDATION_FAILED');
  });
});
