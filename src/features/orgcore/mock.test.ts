/**
 * Phase 7 web: the in-browser mock of PHASE7_CONTRACT §1–§5 (final shapes §11.1–§11.6) through the HTTP client, every answer parsed with the
 * screens' zod schemas. Covers the exit-criteria behaviours the screens rely on: duplicate detection (exact + fuzzy
 * within 200 m, override with a master reason), transfer keeps history, imports (preview, partial commit, error
 * report, idempotent re-import, background job), beat impact confirmation, boundary validation.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createHttpClient, createMockServer } from '@/api';
import { seedPlatform } from '@/data/seed/platform';
import { usePlatform } from '@/store/platform';
import { useSession } from '@/store/session';
import { getWs } from '@/store/workspaces';
import { authzOf, installRbacMock } from '@/features/rbac/mock';
import { installPlatformMock, mockTenantUsers } from '@/features/platform/mock';
import { installHierarchyMock, mockTreeNodes } from '@/features/hierarchy/mock';
import { installStudioMock } from '@/features/studio/mock';
import { parseCsv } from '@/features/studio/csv';
import { installOrgCoreMock, mockOrgCoreState, setMockImportDelay } from './mock';
import {
  beatDetailSchema,
  beatImpactSchema,
  boundarySaveResultSchema,
  calendarSchema,
  customer360Schema,
  customerHistoryEntrySchema,
  customerDetailSchema,
  customerImpactSchema,
  customerNoteSchema,
  customerRowSchema,
  customerStatusResultSchema,
  employeeAsOfSchema,
  orgModuleSchema,
  orgModulesSchema,
  orgNextCodesSchema,
  roleHistoryEntrySchema,
  employeeDependentsSchema,
  employeeHistoryEntrySchema,
  employeeMoveResultSchema,
  geofenceSchema,
  duplicateReviewSchema,
  employeeDetailSchema,
  employeeRowSchema,
  employeeTerritoriesViewSchema,
  importJobSchema,
  territoryBoundaryListItemSchema,
  importRowSchema,
  locateResultSchema,
  orgProfileSchema,
  orgSettingsSchema,
  teamMemberSchema,
  teamSchema,
  territoryBoundarySchema,
} from './schemas';
import { REPORTING_TREE, TERRITORY_TREE } from '@/features/hierarchy/schemas';
import { orgDayOf } from '@/lib/time';

const server = createMockServer();
const api = createHttpClient({ baseUrl: '/api/v1', fetch: server.fetch, maxRetries: 0, defaultHeaders: { 'X-App-Platform': 'web' } });
let caller = { tenantId: 'ten_nova', userId: '' };
const auth = { tenantCaller: () => ({ ...caller, viaToken: false }) };
installRbacMock(server, auth, { persist: false });
installPlatformMock(server, { platformCaller: () => null, adminTenant: () => caller.tenantId }, { persist: false });
installHierarchyMock(server, auth, { persist: false });
installStudioMock(server, auth, { persist: false });
installOrgCoreMock(server, auth, { persist: false });

async function fail(p: Promise<unknown>): Promise<{ code: string; status: number; details?: unknown }> {
  try {
    await p;
  } catch (e) {
    return e as { code: string; status: number; details?: unknown };
  }
  throw new Error('expected the request to fail');
}
const R = 'unit test reason';
// The organization's day, like the mock (a UTC date differs from 00:00 to 05:30 IST).
const today = () => orgDayOf();

beforeAll(() => {
  usePlatform.setState(seedPlatform('SAMPLE'));
  useSession.setState({ tenantId: 'ten_nova' });
  const ws = getWs('ten_nova');
  caller = { tenantId: 'ten_nova', userId: ws.employees.find((e) => e.roleIds.includes('role_org_admin'))!.id };
});
beforeEach(() => {
  mockOrgCoreState().tenants = {};
});

describe('§13.B0 sensible dates', () => {
  const YEAR = [{ path: 'date', message: 'Expected a year from 1900 to 2199' }];
  it('a date outside 1900–2199 is a field error with the server\'s path and words; five-digit years stay "not a date"', async () => {
    expect(await fail(api.post('/admin/holidays', { date: '2300-01-26', name: 'Far', typeCode: 'FESTIVAL', reason: R }))).toMatchObject({ code: 'VALIDATION_FAILED', status: 400, details: YEAR });
    expect(await fail(api.post('/admin/holidays', { date: '1899-12-31', name: 'Far', typeCode: 'FESTIVAL', reason: R }))).toMatchObject({ details: YEAR });
    // The edges are in range.
    await api.post('/admin/holidays', { date: '1900-01-01', name: 'First', typeCode: 'FESTIVAL', reason: R });
    await api.post('/admin/holidays', { date: '2199-12-31', name: 'Last', typeCode: 'FESTIVAL', reason: R });
    // Query dates too (path = the query key); free text never.
    expect(await fail(api.get('/admin/audit-logs', { query: { from: '2300-01-01T00:00:00.000Z' } }))).toMatchObject({ details: [{ path: 'from', message: 'Expected a year from 1900 to 2199' }] });
    await api.get('/admin/employees', { query: { q: '2300-01-01' } });
    // Nested body paths, like Zod's.
    expect(await fail(api.post('/admin/employees', { name: 'Year', mobile: '9812300001', roleKeys: ['FIELD_EMPLOYEE'], profile: { joiningDate: '2300-01-01' } }))).toMatchObject({ details: [{ path: 'profile.joiningDate' }] });
  });
  it('an update may send back an old stored date unchanged; a changed one outside the range is refused', async () => {
    const h = (await api.post('/admin/holidays', { date: '2026-03-03', name: 'Test day', typeCode: 'FESTIVAL', reason: R })).data as { id: string; version: number };
    // A value stored before the rule (year 0027, "a year still being typed").
    const stored = mockOrgCoreState().tenants.ten_nova.holidays.find((x) => x.id === h.id)!;
    stored.date = '0027-01-26';
    const same = (await api.patch(`/admin/holidays/${h.id}`, { date: '0027-01-26', name: 'Test day (old)', version: h.version, reason: R })).data as { name: string; date: string; version: number };
    expect([same.name, same.date]).toEqual(['Test day (old)', '0027-01-26']);
    expect(await fail(api.patch(`/admin/holidays/${h.id}`, { date: '0028-01-26', version: same.version, reason: R }))).toMatchObject({ code: 'VALIDATION_FAILED', details: YEAR });
    await api.patch(`/admin/holidays/${h.id}`, { date: '2027-03-03', version: same.version, reason: R });
  });
});

describe('organization settings and calendars (§1)', () => {
  it('reads defaults, updates with version + reason, refuses a stale version', async () => {
    const s = orgSettingsSchema.parse((await api.get('/admin/org-settings')).data);
    expect(s.distanceUnit).toBe('KM');
    expect(await fail(api.patch('/admin/org-settings', { distanceUnit: 'MI', version: s.version }))).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(await fail(api.patch('/admin/org-settings', { timezone: 'UTC', version: s.version, reason: R }))).toMatchObject({ code: 'VALIDATION_FAILED' });
    const s2 = orgSettingsSchema.parse((await api.patch('/admin/org-settings', { distanceUnit: 'MI', weekStart: 7, privacyText: { hi: 'गोपनीयता' }, planning: { daysAhead: 30 }, version: s.version, reason: R })).data);
    expect(s2).toMatchObject({ distanceUnit: 'MI', weekStart: 7, version: s.version + 1, timezone: 'Asia/Kolkata' });
    expect(s2.privacyText.hi).toBe('गोपनीयता');
    expect(s2.planning.daysAhead).toBe(30);
    expect(await fail(api.patch('/admin/org-settings', { currency: 'USD', version: s.version, reason: R }))).toMatchObject({ code: 'CONFLICT', status: 409 });
    expect(await fail(api.patch('/admin/org-settings', { planning: { lockTime: '25:00' }, version: s2.version, reason: R }))).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('calendars: shifts, weekly offs (alternate weeks, half day), default rules, holidays', async () => {
    const [cal] = z.array(calendarSchema).parse((await api.get('/admin/calendars')).data);
    expect(cal).toMatchObject({ code: 'GENERAL', isDefault: true, weeklyOffs: [{ weekday: 7, weeks: [], halfDay: false }] });
    expect(cal.shifts[0]).toMatchObject({ code: 'GENERAL', startTime: '09:30', endTime: '18:30', graceMinutes: 15, breakMinutes: 60, isDefault: true });
    expect(await fail(api.patch(`/admin/calendars/${cal.id}`, { active: false, version: cal.version, reason: R }))).toMatchObject({ code: 'CONFLICT' });
    const night = calendarSchema.parse((await api.post('/admin/calendars', { code: 'NIGHT', name: 'Night', reason: R })).data);
    expect(await fail(api.post(`/admin/calendars/${night.id}/shifts`, { code: 'N', name: 'Night', startTime: '22:00', endTime: '22:00', reason: R }))).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(await fail(api.post(`/admin/calendars/${night.id}/shifts`, { code: 'N', name: 'Night', startTime: '22:00', endTime: '23:00', breakMinutes: 90, reason: R }))).toMatchObject({ code: 'VALIDATION_FAILED' });
    const shift = (await api.post(`/admin/calendars/${night.id}/shifts`, { code: 'N', name: 'Night', startTime: '22:00', endTime: '06:00', graceMinutes: 10, breakMinutes: 30, reason: R })).data as { isDefault: boolean };
    expect(shift.isDefault).toBe(true);
    const withOffs = calendarSchema.parse((await api.put(`/admin/calendars/${night.id}/weekly-offs`, { items: [{ weekday: 6, weeks: [1, 3], halfDay: true }], version: night.version + 1, reason: R })).data);
    expect(withOffs.weeklyOffs).toEqual([{ weekday: 6, weeks: [1, 3], halfDay: true }]);
    const made = calendarSchema.parse((await api.patch(`/admin/calendars/${night.id}`, { isDefault: true, version: withOffs.version, reason: R })).data);
    expect(made.isDefault).toBe(true);
    const list = z.array(calendarSchema).parse((await api.get('/admin/calendars')).data);
    expect(list.filter((c) => c.isDefault).map((c) => c.code)).toEqual(['NIGHT']);
    const h = (await api.post('/admin/holidays', { date: `${new Date().getFullYear()}-11-14`, name: 'Diwali', typeCode: 'FESTIVAL', reason: R })).data as { id: string };
    expect(h.id).toBeTruthy();
    expect(await fail(api.post('/admin/holidays', { date: `${new Date().getFullYear()}-11-14`, name: 'Diwali', typeCode: 'FESTIVAL', reason: R }))).toMatchObject({ code: 'CONFLICT' });
    expect(await fail(api.post('/admin/holidays', { date: `${new Date().getFullYear()}-11-15`, name: 'X', typeCode: 'NOPE', reason: R }))).toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('employees (§2)', () => {
  it('creates with an automatic employee ID (§11.2 body), refuses a duplicate mobile, unknown master codes and missing roles', async () => {
    const next = (await api.get('/admin/employees/next-code')).data as { employeeCode: string | null };
    const node = mockTreeNodes('ten_nova', TERRITORY_TREE)[1];
    const e = employeeDetailSchema.parse((await api.post('/admin/employees', { name: 'Test Person', mobile: '9811111111', roleKeys: ['FIELD_EMPLOYEE'], profile: { departmentCode: 'SALES' }, territories: { primaryNodeId: node.id, additionalNodeIds: [] } })).data);
    expect(e.employeeCode).toBe(next.employeeCode);
    expect(e.departmentCode).toBe('SALES');
    expect(e.territory).toMatchObject({ nodeId: node.id, name: node.name });
    expect(await fail(api.post('/admin/employees', { name: 'Other', mobile: '9811111111', roleKeys: ['FIELD_EMPLOYEE'] }))).toMatchObject({ code: 'DUPLICATE', status: 409, details: { field: 'mobile' } });
    expect(await fail(api.post('/admin/employees', { name: 'Other', mobile: '9811111112', roleKeys: ['FIELD_EMPLOYEE'], profile: { departmentCode: 'NOPE' } }))).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(await fail(api.post('/admin/employees', { name: 'Other', mobile: '9811111113' }))).toMatchObject({ code: 'VALIDATION_FAILED' });
    const page = await api.get('/admin/employees', { query: { search: 'Test Person' } });
    expect(z.array(employeeRowSchema).parse(page.data).map((r) => r.id)).toEqual([e.id]);
    // PUT territories: a different primary = transfer; the old row ends the day before and shows in history.
    const other = mockTreeNodes('ten_nova', TERRITORY_TREE)[2];
    const view = employeeTerritoriesViewSchema.parse((await api.put(`/admin/employees/${e.id}/territories`, { primaryNodeId: other.id, additionalNodeIds: [node.id], reason: R })).data);
    expect(view.current.map((x) => [x.nodeId, x.isPrimary])).toEqual(expect.arrayContaining([[other.id, true], [node.id, false]]));
    // Teams: one primary team at a time.
    const t1 = teamSchema.parse((await api.post('/admin/teams', { code: 'T-ONE', name: 'One', reason: R })).data);
    const t2 = teamSchema.parse((await api.post('/admin/teams', { code: 'T-TWO', name: 'Two', reason: R })).data);
    expect(await fail(api.post('/admin/teams', { code: 't-one', name: 'Dup', reason: R }))).toMatchObject({ code: 'DUPLICATE', status: 409 });
    expect((await api.post(`/admin/teams/${t1.id}/members`, { add: [{ userId: e.id }], reason: R })).data).toMatchObject({ added: 1, removed: 0 });
    await api.post(`/admin/teams/${t2.id}/members`, { add: [{ userId: e.id, isPrimary: true }], reason: R });
    const m1 = z.array(teamMemberSchema).parse((await api.get(`/admin/teams/${t1.id}/members`, { query: { history: 'true' } })).data);
    expect(m1[0].effectiveTo).not.toBeNull();
    expect(employeeRowSchema.parse((await api.get(`/admin/employees/${e.id}`)).data).team).toMatchObject({ id: t2.id });
  });

  it('transfer (§11.3): dependents, preview changes nothing, commit hands customers over and keeps history', async () => {
    const users = mockTenantUsers('ten_nova').filter((u) => u.status === 'ACTIVE' && u.id !== caller.userId);
    const list = z.array(customerRowSchema).parse((await api.get('/admin/customers', { query: { pageSize: 100 } })).data);
    const owned = list.find((c) => c.assignedUserId && c.assignedUserId !== caller.userId)!;
    const person = owned.assignedUserId!;
    const other = users.find((u) => u.id !== person)!;
    const node = mockTreeNodes('ten_nova', REPORTING_TREE)[1];
    const deps = employeeDependentsSchema.parse((await api.get(`/admin/employees/${person}/dependents`)).data);
    const cust = deps.groups.find((g) => g.group === 'customers')!;
    expect(cust).toMatchObject({ modes: ['KEEP', 'REASSIGN', 'UNASSIGN'], defaultTransferMode: 'KEEP', defaultExitMode: 'UNASSIGN' });
    expect(cust.count).toBeGreaterThan(0);
    const body = { reporting: { toNodeId: node.id }, reassignments: [{ group: 'customers', mode: 'REASSIGN', toUserId: other.id }], reason: R };
    const pv = employeeMoveResultSchema.parse((await api.post(`/admin/employees/${person}/transfer/preview`, body)).data);
    expect(pv).toMatchObject({ kind: 'TRANSFER', preview: true, historyId: null });
    expect(pv.after.reporting?.nodeId).toBe(node.id);
    expect(customerDetailSchema.parse((await api.get(`/admin/customers/${owned.id}`)).data).assignedUserId).toBe(person);
    const missing = await fail(api.post(`/admin/employees/${person}/transfer`, { ...body, reassignments: [{ group: 'customers', mode: 'REASSIGN' }] }));
    expect(missing).toMatchObject({ code: 'VALIDATION_FAILED', details: [{ path: 'reassignments.0.toUserId', code: 'REQUIRED' }] });
    expect(await fail(api.post(`/admin/employees/${person}/transfer`, { ...body, reassignments: [{ group: 'nope', mode: 'KEEP' }] }))).toMatchObject({ details: [{ code: 'UNKNOWN_GROUP' }] });
    expect(await fail(api.post(`/admin/employees/${person}/transfer`, { reason: R }))).toMatchObject({ code: 'VALIDATION_FAILED', details: [{ code: 'NO_CHANGE' }] });
    const res = employeeMoveResultSchema.parse((await api.post(`/admin/employees/${person}/transfer`, body)).data);
    expect(res.preview).toBe(false);
    expect(res.historyId).toBeTruthy();
    expect(res.reassignments.find((r) => r.group === 'customers')).toMatchObject({ mode: 'REASSIGN', toUserId: other.id, count: cust.count });
    expect(customerDetailSchema.parse((await api.get(`/admin/customers/${owned.id}`)).data).assignedUserId).toBe(other.id);
    const hist = z.array(employeeHistoryEntrySchema).parse((await api.get(`/admin/employees/${person}/history`)).data);
    expect(hist[0]).toMatchObject({ id: res.historyId, type: 'TRANSFER', effectiveOn: today() });
    expect(hist[0].after?.reporting?.nodeId).toBe(node.id);
    const c360 = customer360Schema.parse((await api.get(`/admin/customers/${owned.id}/360`)).data);
    expect(c360.assignments[0]).toMatchObject({ userId: other.id, validTo: null });
    // P11-C65: the typed reason stays with the office; the work's histories get the neutral code and no text
    expect(c360.assignments[0]).toMatchObject({ reason: null, systemReason: 'HANDED_OVER' });
    const custHist = z.array(customerHistoryEntrySchema).parse((await api.get(`/admin/customers/${owned.id}/history`)).data);
    expect(custHist[0]).toMatchObject({ action: 'REASSIGNED', reason: null, systemReason: 'HANDED_OVER' });
    expect(JSON.stringify(c360)).not.toContain(R);
    expect(hist[0].reason).toBe(R);
    // server 48a4dd4: the reason in the person's history is for the office only (employee.record.edit or hierarchy.assignment.manage)
    const office = caller;
    const viewer = getWs('ten_nova').employees.find((e) => {
      const p = authzOf('ten_nova', e.id).permissions;
      return p.includes('employee.record.view') && !p.includes('employee.record.edit') && !p.includes('hierarchy.assignment.manage') && authzOf('ten_nova', e.id).scopesByPermission['employee.record.view']?.dataScope === 'ORG';
    });
    expect(viewer).toBeTruthy();
    if (viewer) {
      caller = { tenantId: 'ten_nova', userId: viewer.id };
      const seen = z.array(employeeHistoryEntrySchema).parse((await api.get(`/admin/employees/${person}/history`)).data);
      expect(seen[0]).toMatchObject({ id: res.historyId, reason: null });
      caller = office;
    }
    // P11-C51: the phones as before the move; a transfer leaves the app usable
    expect(res.contact).toMatchObject({ unsentAfter: 'STILL_ACCEPTED' });
    // what each phone last reported, or null for an app that does not report it (never 0 for unknown)
    for (const d of res.contact!.devices) expect(d.unsent).toEqual(getWs('ten_nova').devices.find((x) => x.id === d.id)?.unsent ?? null);
  });

  it('exit preview: a phone that reported its queue gives UNSENT_WORK with the sums of the active phones (P11-C51)', async () => {
    const d = getWs('ten_nova').devices.find((x) => x.status === 'ACTIVE' && x.unsent && x.unsent.operations + x.unsent.files > 0)!;
    expect(d).toBeTruthy();
    const pv = employeeMoveResultSchema.parse((await api.post(`/admin/employees/${d.employeeId}/exit/preview`, { kind: 'EXIT', exitReasonCode: 'RESIGNED', reassignments: [], reason: R })).data);
    expect(pv.warnings.find((w) => w.code === 'UNSENT_WORK')?.params).toMatchObject({ operations: d.unsent!.operations, files: d.unsent!.files, oldestAt: d.unsent!.oldestAt });
    expect(pv.contact?.devices.find((x) => x.id === d.id)?.unsent).toMatchObject({ operations: d.unsent!.operations });
  });

  it('exit (§11.3): EXIT ends placements, the person becomes EXITED; own account and future dates are refused', async () => {
    const person = mockTenantUsers('ten_nova').find((u) => u.status === 'ACTIVE' && u.id !== caller.userId)!;
    const deps = employeeDependentsSchema.parse((await api.get(`/admin/employees/${person.id}/dependents`)).data);
    expect(deps.groups.find((g) => g.group === 'placements')).toMatchObject({ modes: ['AUTO'], defaultExitMode: 'END' });
    const tomorrow = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    expect(await fail(api.post(`/admin/employees/${person.id}/exit`, { kind: 'EXIT', lastWorkingDay: tomorrow, reassignments: [], reason: R }))).toMatchObject({ details: [{ path: 'lastWorkingDay', code: 'IN_FUTURE' }] });
    expect(await fail(api.post(`/admin/employees/${person.id}/exit`, { kind: 'EXIT', exitReasonCode: 'NOPE', reassignments: [], reason: R }))).toMatchObject({ details: [{ path: 'exitReasonCode', code: 'NOT_IN_LIST' }] });
    const res = employeeMoveResultSchema.parse((await api.post(`/admin/employees/${person.id}/exit`, { kind: 'EXIT', exitReasonCode: 'RESIGNED', reassignments: [], reason: R })).data);
    expect(res).toMatchObject({ kind: 'EXIT', after: { status: 'EXITED', reporting: null }, contact: { unsentAfter: 'CANNOT_BE_SENT' } });
    const hist = z.array(employeeHistoryEntrySchema).parse((await api.get(`/admin/employees/${person.id}/history`)).data);
    // As on the server: a STATUS row (ACTIVE → EXITED) and an EXIT row (before / after snapshots).
    expect(hist.find((h) => h.type === 'STATUS')).toMatchObject({ toStatus: 'EXITED' });
    expect(hist.find((h) => h.type === 'EXIT')?.after?.status).toBe('EXITED');
    // §11.9.9 (SEC2-L3): an exited person's roles never change again.
    const u = z.object({ version: z.number(), roles: z.array(z.object({ id: z.string() }).loose()) }).loose().parse((await api.get(`/admin/users/${person.id}`)).data);
    expect(await fail(api.put(`/admin/users/${person.id}/roles`, { roleIds: u.roles.map((r) => r.id), version: u.version, reason: R }))).toMatchObject({ status: 409, code: 'INVALID_TRANSITION', details: { reason: 'USER_EXITED' } });
    expect(await fail(api.post(`/admin/employees/${caller.userId}/exit`, { kind: 'DEACTIVATE', reassignments: [], reason: R }))).toMatchObject({ code: 'INVALID_TRANSITION', details: { reason: 'SELF' } });
  });
});

describe('customers (§11.5)', () => {
  const base = { name: 'Shree Ganesh Medical Stores', phone: '9822222222', lat: 18.52, lng: 73.85 };
  it('exact phone and fuzzy name within 200 m are suspected duplicates; override with a master reason records candidates', async () => {
    const a = customerDetailSchema.parse((await api.post('/admin/customers', base)).data);
    expect(a.code).toMatch(/^CUS-/);
    const byPhone = await fail(api.post('/admin/customers', { name: 'Totally different', phone: '+91 98222 22222' }));
    expect(byPhone).toMatchObject({ code: 'DUPLICATE_SUSPECTED', status: 409 });
    expect((byPhone.details as { candidates: { id: string; matchedOn: string[]; score: number }[] }).candidates[0]).toMatchObject({ id: a.id, matchedOn: ['phone'], score: 1 });
    // ~150 m away, similar name → fuzzy; ~300 m away → not.
    const near = await fail(api.post('/admin/customers', { name: 'Shree Ganesh Medical Store', lat: 18.5213, lng: 73.85 }));
    expect((near.details as { candidates: { matchedOn: string[] }[] }).candidates[0].matchedOn).toEqual(['name']);
    const far = customerDetailSchema.parse((await api.post('/admin/customers', { name: 'Shree Ganesh Medical Store', lat: 18.5228, lng: 73.85 })).data);
    expect(far.id).toBeTruthy();
    expect(await fail(api.post('/admin/customers', { ...base, duplicateOverride: { reason: 'NOPE' } }))).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(await fail(api.post('/admin/customers', { ...base, code: a.code, duplicateOverride: { reason: 'NEW_BRANCH' } }))).toMatchObject({ code: 'DUPLICATE', details: { field: 'code' } });
    const b = customerDetailSchema.parse((await api.post('/admin/customers', { ...base, duplicateOverride: { reason: 'NEW_BRANCH', remark: 'second shop' } })).data);
    const queue = z.array(duplicateReviewSchema).parse((await api.get('/admin/customers/duplicates')).data);
    const row = queue.find((d) => d.customerId === b.id)!;
    expect(row).toMatchObject({ candidateId: a.id, candidateCode: a.code, overrideReasonCode: 'NEW_BRANCH', remark: 'second shop', status: 'OPEN' });
    const resolved = duplicateReviewSchema.parse((await api.post(`/admin/customers/duplicates/${row.id}/resolve`, { resolution: 'NOT_DUPLICATE', reason: R })).data);
    expect(resolved.status).toBe('NOT_DUPLICATE');
    expect(await fail(api.post(`/admin/customers/duplicates/${row.id}/resolve`, { resolution: 'NOT_DUPLICATE', reason: R }))).toMatchObject({ code: 'CONFLICT', details: { reason: 'ALREADY_RESOLVED' } });
  });

  it('parent customers cannot loop; deactivation cancels future visits and keeps the customer flagged on its beats (§11.9.5)', async () => {
    const a = customerDetailSchema.parse((await api.post('/admin/customers', { name: 'Parent Co' })).data);
    const b = customerDetailSchema.parse((await api.post('/admin/customers', { name: 'Child Co', parentCustomerId: a.id })).data);
    expect(await fail(api.patch(`/admin/customers/${a.id}`, { parentCustomerId: b.id, version: a.version, reason: R }))).toMatchObject({ code: 'VALIDATION_FAILED', details: [{ path: 'parentCustomerId', code: 'CYCLE' }] });
    const beat = beatDetailSchema.parse((await api.get('/admin/beats/' + z.array(z.object({ id: z.string() }).loose()).parse((await api.get('/admin/beats')).data)[0].id)).data);
    const member = beat.customers[0];
    const impact = customerImpactSchema.parse((await api.post(`/admin/customers/${member.customerId}/deactivate/preview`, {})).data);
    expect(impact.beats).toBeGreaterThan(0);
    expect(impact.cancellableVisits).toBeLessThanOrEqual(impact.futureVisits);
    const cur = customerDetailSchema.parse((await api.get(`/admin/customers/${member.customerId}`)).data);
    const off = customerStatusResultSchema.parse((await api.post(`/admin/customers/${member.customerId}/deactivate`, { version: cur.version, reason: R })).data);
    expect(off.status).toBe('INACTIVE');
    expect(off.effects).toEqual({ visitsCancelled: impact.cancellableVisits, visitsKept: impact.keptVisits, beatsUpdated: impact.beats });
    const after = beatDetailSchema.parse((await api.get(`/admin/beats/${beat.id}`)).data);
    expect(after.customers.find((x) => x.customerId === member.customerId)?.active).toBe(false);
    expect(after.customers.filter((x) => x.customerId !== member.customerId && !x.outOfScope).every((x) => x.active === true)).toBe(true);
    const again = customerStatusResultSchema.parse((await api.post(`/admin/customers/${member.customerId}/activate`, { version: off.version, reason: R })).data);
    expect(again.effects.visitsCancelled).toBe(0);
    const hist = (await api.get(`/admin/customers/${member.customerId}/history`)).data as { action: string }[];
    expect(hist.slice(0, 2).map((h) => h.action)).toEqual(['ACTIVATED', 'DEACTIVATED']);
  });
});

describe('§11.9 additions', () => {
  it('notes: append-only list, newest first, on the 360 and its timeline; text 1..2000', async () => {
    const [row] = z.array(customerRowSchema).parse((await api.get('/admin/customers')).data);
    expect(z.array(customerNoteSchema).parse((await api.get(`/admin/customers/${row.id}/notes`)).data)).toEqual([]);
    expect(await fail(api.post(`/admin/customers/${row.id}/notes`, { text: '  ' }))).toMatchObject({ code: 'VALIDATION_FAILED', details: [{ path: 'text', code: 'REQUIRED' }] });
    expect(await fail(api.post(`/admin/customers/${row.id}/notes`, { text: 'x'.repeat(2001) }))).toMatchObject({ code: 'VALIDATION_FAILED' });
    const first = customerNoteSchema.parse((await api.post(`/admin/customers/${row.id}/notes`, { text: 'First' })).data);
    await new Promise((r) => setTimeout(r, 2));
    customerNoteSchema.parse((await api.post(`/admin/customers/${row.id}/notes`, { text: 'Second' })).data);
    const list = z.array(customerNoteSchema).parse((await api.get(`/admin/customers/${row.id}/notes`)).data);
    expect(list.map((n) => n.text)).toEqual(['Second', 'First']);
    const v = customer360Schema.parse((await api.get(`/admin/customers/${row.id}/360`)).data);
    expect(v.notes.map((n) => n.id)).toContain(first.id);
    expect(v.timeline.find((x) => x.id === `n:${first.id}`)).toMatchObject({ kind: 'NOTE', title: 'NOTE', detail: 'First' });
  });

  it('the class suggests the visit frequency on create unless one is given (§11.9.4)', async () => {
    const a = customerDetailSchema.parse((await api.post('/admin/customers', { name: 'Class A shop', customerClass: 'A' })).data);
    expect(a.visitFrequency).toBe('WEEKLY');
    const b = customerDetailSchema.parse((await api.post('/admin/customers', { name: 'Class B shop', customerClass: 'B', visitFrequency: 'MONTHLY' })).data);
    expect(b.visitFrequency).toBe('MONTHLY');
  });

  it('employee role history and as-of roles (§11.9.1)', async () => {
    const hist = z.array(roleHistoryEntrySchema).parse((await api.get(`/admin/employees/${caller.userId}/role-history`)).data);
    expect(hist.length).toBeGreaterThan(0);
    expect(hist[0]).toMatchObject({ validTo: null, source: 'BACKFILL' });
    const asOf = employeeAsOfSchema.parse((await api.get(`/admin/employees/${caller.userId}/as-of`, { query: { date: today() } })).data);
    expect(asOf.roles.map((r) => r.key)).toEqual(expect.arrayContaining(hist.map((h) => h.key)));
    const before = employeeAsOfSchema.parse((await api.get(`/admin/employees/${caller.userId}/as-of`, { query: { date: '1990-01-01' } })).data);
    expect(before.roles).toEqual([]);
  });

  it('next codes preview without taking a number (§11.9.7)', async () => {
    const a = orgNextCodesSchema.parse((await api.get('/admin/org-settings/next-codes')).data);
    const b = orgNextCodesSchema.parse((await api.get('/admin/org-settings/next-codes')).data);
    expect(b).toEqual(a);
    const beat = beatDetailSchema.parse((await api.post('/admin/beats', { name: 'Preview beat', reason: R })).data);
    expect(beat.code).toBe(a.beatCode);
  });

  it('modules: list, switch off with reason + version, conflict, not in plan, settings (§11.9.2)', async () => {
    const list = orgModulesSchema.parse((await api.get('/admin/modules')).data);
    const on = list.modules.find((m) => m.inSubscription && m.settings.fields.length > 0)!;
    expect(on).toBeTruthy();
    expect(await fail(api.patch(`/admin/modules/${on.key}`, { version: on.version, reason: R }))).toMatchObject({ code: 'VALIDATION_FAILED', details: [{ path: 'enabled', code: 'NO_CHANGE' }] });
    const off = orgModuleSchema.parse((await api.patch(`/admin/modules/${on.key}`, { enabled: false, version: on.version, reason: R })).data);
    expect(off).toMatchObject({ orgEnabled: false, enabled: false, version: on.version + 1, reason: R });
    expect(await fail(api.patch(`/admin/modules/${on.key}`, { enabled: true, version: on.version, reason: R }))).toMatchObject({ code: 'CONFLICT', details: { reason: 'VERSION_CONFLICT', currentVersion: off.version } });
    const back = orgModuleSchema.parse((await api.patch(`/admin/modules/${on.key}`, { enabled: true, version: off.version, reason: R })).data);
    expect(back.enabled).toBe(true);
    const outside = list.modules.find((m) => !m.inSubscription);
    if (outside) expect(await fail(api.patch(`/admin/modules/${outside.key}`, { enabled: true, version: 0, reason: R }))).toMatchObject({ code: 'MODULE_NOT_ENABLED', status: 403, details: { reason: 'NOT_IN_SUBSCRIPTION' } });
    const f = on.settings.fields.find((x) => x.kind === 'bool')!;
    const [section, field] = [f.section, f.path.slice(f.section.length + 1)];
    const cur = on.settings.values[section]?.[field] ?? f.default;
    expect(await fail(api.patch(`/admin/modules/${on.key}`, { settings: { other: { x: 1 } }, version: back.version, policyVersion: list.policyVersion, reason: R }))).toMatchObject({ code: 'VALIDATION_FAILED', details: [{ path: 'settings.other', code: 'NOT_A_MODULE_SETTING' }] });
    const saved = orgModuleSchema.parse((await api.patch(`/admin/modules/${on.key}`, { settings: { [section]: { [field]: !cur } }, version: back.version, policyVersion: list.policyVersion, reason: R })).data);
    expect(saved.settings.values[section]?.[field]).toBe(!cur);
    expect(await fail(api.patch(`/admin/modules/${on.key}`, { settings: { [section]: { [field]: cur } }, version: back.version, policyVersion: list.policyVersion, reason: R }))).toMatchObject({ code: 'CONFLICT' });
  });
});

describe('beats (§11.6)', () => {
  it('a change that touches planned visits needs confirmation; the sequence is saved with history', async () => {
    const [row] = z.array(z.object({ id: z.string() }).loose()).parse((await api.get('/admin/beats')).data);
    const beat = beatDetailSchema.parse((await api.get(`/admin/beats/${row.id}`)).data);
    const ids = beat.customers.map((c) => c.customerId);
    const reversed = [...ids].reverse();
    const impact = beatImpactSchema.parse((await api.post(`/admin/beats/${beat.id}/impact`, { op: 'SEQUENCE', customerIds: reversed })).data);
    expect(impact.futureVisits).toBeGreaterThan(0);
    const refused = await fail(api.put(`/admin/beats/${beat.id}/customers`, { customerIds: reversed, version: beat.version, reason: R, confirmImpact: false }));
    expect(refused).toMatchObject({ code: 'IMPACT_CONFIRMATION_REQUIRED', status: 409 });
    const saved = beatDetailSchema.parse((await api.put(`/admin/beats/${beat.id}/customers`, { customerIds: reversed, version: beat.version, reason: R, confirmImpact: true })).data);
    expect(saved.customers.map((c) => c.customerId)).toEqual(reversed);
    expect(saved.history[0].action).toBe('CUSTOMERS_CHANGED');
    expect(await fail(api.put(`/admin/beats/${beat.id}/customers`, { customerIds: [ids[0], ids[0]], version: saved.version, reason: R, confirmImpact: true }))).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('an empty code is generated; a taken code is DUPLICATE', async () => {
    const b = beatDetailSchema.parse((await api.post('/admin/beats', { name: 'New beat', preferredDays: ['MON'], reason: R })).data);
    expect(b.code).toMatch(/^BEAT-\d{4}$/);
    expect(await fail(api.post('/admin/beats', { code: b.code.toLowerCase(), name: 'Other', reason: R }))).toMatchObject({ code: 'DUPLICATE', details: { field: 'code' } });
  });
});

describe('territory and geofences (§11.4)', () => {
  const square = { type: 'Polygon', coordinates: [[[73.8, 18.5], [73.9, 18.5], [73.9, 18.6], [73.8, 18.6], [73.8, 18.5]]] };
  it('validates boundaries (self-intersection), saves with a version, locates a point, keeps history', async () => {
    const root = mockTreeNodes('ten_nova', TERRITORY_TREE).find((n) => !n.parentId)!;
    const bow = { type: 'Polygon', coordinates: [[[73.8, 18.5], [73.9, 18.6], [73.9, 18.5], [73.8, 18.6], [73.8, 18.5]]] };
    const bad = await fail(api.put(`/admin/territories/${root.id}/boundary`, { format: 'DRAWN', geometry: bow, reason: R }));
    expect(bad).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect((bad.details as { code: string }[]).map((i) => i.code)).toContain('SELF_INTERSECTION');
    const kml = `<?xml version="1.0"?><kml><Placemark><Polygon><outerBoundaryIs><LinearRing><coordinates>73.8,18.5 73.9,18.5 73.9,18.6 73.8,18.6 73.8,18.5</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark></kml>`;
    const saved = boundarySaveResultSchema.parse((await api.put(`/admin/territories/${root.id}/boundary`, { format: 'KML', kml, reason: R })).data);
    expect(saved).toMatchObject({ nodeId: root.id, vertexCount: 4, source: 'KML', warnings: [] });
    expect(await fail(api.put(`/admin/territories/${root.id}/boundary`, { format: 'DRAWN', geometry: square, version: saved.version + 5, reason: R }))).toMatchObject({ code: 'CONFLICT', details: { reason: 'VERSION_CONFLICT' } });
    const got = territoryBoundarySchema.parse((await api.get(`/admin/territories/${root.id}/boundary`)).data);
    expect(got.version).toBe(saved.version);
    const loc = locateResultSchema.parse((await api.get('/admin/territories/locate', { query: { lat: 18.55, lng: 73.85 } })).data);
    expect(loc.nodes.map((n) => n.nodeId)).toContain(root.id);
    const hist = (await api.get(`/admin/territories/${root.id}/boundary/history`)).data as { action: string }[];
    expect(hist[0].action).toBe('SAVED');
  });

  it('§11.8.3 boundary list: paged, geometry null unless asked for (top level of the map asks geometry=full)', async () => {
    const root = mockTreeNodes('ten_nova', TERRITORY_TREE).find((n) => !n.parentId)!;
    const square = { type: 'Polygon', coordinates: [[[73.8, 18.5], [73.9, 18.5], [73.9, 18.6], [73.8, 18.6], [73.8, 18.5]]] };
    await api.put(`/admin/territories/${root.id}/boundary`, { format: 'DRAWN', geometry: square, reason: R }).catch(() => undefined);
    const plain = await api.get('/admin/territories/boundaries', { schema: z.array(territoryBoundaryListItemSchema) });
    expect(plain.pagination).toBeTruthy();
    expect(plain.data.length).toBeGreaterThan(0);
    expect(plain.data.every((b) => b.geometry === null)).toBe(true);
    const full = await api.get('/admin/territories/boundaries', { query: { geometry: 'full' }, schema: z.array(territoryBoundaryListItemSchema) });
    expect(full.data.every((b) => b.geometry !== null)).toBe(true);
    const sub = await api.get('/admin/territories/boundaries', { query: { rootNodeId: root.id }, schema: z.array(territoryBoundaryListItemSchema) });
    expect(sub.data.find((b) => b.nodeId === root.id)?.geometry).not.toBeNull();
  });

  it('geofence radius must be 50–5,000 m; codes are unique', async () => {
    const root = mockTreeNodes('ten_nova', TERRITORY_TREE).find((n) => !n.parentId)!;
    const small = await fail(api.post('/admin/geofences', { code: 'GF-1', name: 'Too small', shape: 'CIRCLE', centerLat: 18.5, centerLng: 73.8, radiusM: 20, territoryNodeId: root.id, reason: R }));
    expect(small).toMatchObject({ code: 'VALIDATION_FAILED', details: [{ path: 'radiusM', code: 'OUT_OF_RANGE' }] });
    const g = geofenceSchema.parse((await api.post('/admin/geofences', { code: 'GF-1', name: 'Office', shape: 'CIRCLE', centerLat: 18.5, centerLng: 73.8, radiusM: 200, territoryNodeId: root.id, reason: R })).data);
    expect(g).toMatchObject({ code: 'GF-1', territoryNodeId: root.id, active: true });
    expect(await fail(api.post('/admin/geofences', { code: 'gf-1', name: 'Again', shape: 'CIRCLE', centerLat: 18.5, centerLng: 73.8, radiusM: 200, reason: R }))).toMatchObject({ code: 'DUPLICATE', details: { field: 'code' } });
  });

  it('organization profile: tax ID upper-cased and checked, stale version refused', async () => {
    const o = orgProfileSchema.parse((await api.get('/admin/org-profile')).data);
    expect(await fail(api.patch('/admin/org-profile', { taxId: 'x', version: o.version, reason: R }))).toMatchObject({ details: [{ path: 'taxId', code: 'INVALID_FORMAT' }] });
    const o2 = orgProfileSchema.parse((await api.patch('/admin/org-profile', { taxId: '27aaacn1234f1z5', website: 'https://example.com', version: o.version, reason: R })).data);
    expect(o2).toMatchObject({ taxId: '27AAACN1234F1Z5', website: 'https://example.com', version: o.version + 1 });
    expect(await fail(api.patch('/admin/org-profile', { name: 'X', version: o.version, reason: R }))).toMatchObject({ code: 'CONFLICT' });
  });
});

describe('territory restructure moves customers and beats (§11.7.6)', () => {
  it('REMOVE_LEVEL on the TERRITORY tree warns CUSTOMERS_MOVED and moves them to the parent with history', async () => {
    const H = '/admin/hierarchy/trees/TERRITORY';
    const levels = ((await api.get(`${H}/levels`)).data as { id: string; active: boolean; levelOrder: number }[]).filter((l) => l.active).sort((a, b) => a.levelOrder - b.levelOrder);
    const bottom = levels[levels.length - 1];
    const nodes = mockTreeNodes('ten_nova', TERRITORY_TREE);
    // nodes of the bottom level = the leaves of the tree
    const onBottom = new Set(nodes.filter((n) => !nodes.some((x) => x.parentId === n.id)).map((n) => n.id));
    const list = z.array(customerRowSchema).parse((await api.get('/admin/customers', { query: { pageSize: 100 } })).data);
    const moved = list.find((c) => c.territoryNodeId && onBottom.has(c.territoryNodeId));
    expect(moved, 'a seeded customer sits on a bottom-level territory node').toBeTruthy();
    const parentId = nodes.find((n) => n.id === moved!.territoryNodeId)!.parentId;
    const body = { operation: 'REMOVE_LEVEL', levelId: bottom.id, reassign: { users: [], customers: 'PARENT', openItems: 'PARENT' }, reason: R };
    const p = (await api.post(`${H}/restructure/preview`, body)).data as { previewToken: string; impact: { warnings: { code: string; params?: Record<string, unknown> }[] } };
    const w = p.impact.warnings.find((x) => x.code === 'CUSTOMERS_MOVED');
    expect(w?.params).toMatchObject({ customers: 'PARENT' });
    expect(Number(w?.params?.count)).toBeGreaterThan(0);
    expect(customerDetailSchema.parse((await api.get(`/admin/customers/${moved!.id}`)).data).territoryNodeId).toBe(moved!.territoryNodeId);
    await api.post(`${H}/restructure/apply`, { ...body, previewToken: p.previewToken });
    const after = customerDetailSchema.parse((await api.get(`/admin/customers/${moved!.id}`)).data);
    expect(after.territoryNodeId).toBe(parentId);
    const hist = (await api.get(`/admin/customers/${moved!.id}/history`)).data as { action: string; source: string }[];
    expect(hist[0]).toMatchObject({ action: 'REASSIGNED', source: 'SYSTEM' });
  });
});

describe('imports (shared framework, §11.1)', () => {
  const header = 'employee_code,name,mobile,email,department,designation,grade,employment_type,joining_date,roles,territory_code';
  const csvBlob = (text: string) => new Blob([text], { type: 'text/csv' });
  const upload = async (kind: string, text: string, q: Record<string, string> = {}) => importJobSchema.parse((await api.post(`/admin/imports/${kind}`, csvBlob(text), { query: { fileName: 'file.csv', ...q }, headers: { 'Content-Type': 'text/csv' } })).data);
  const job = async (id: string) => importJobSchema.parse((await api.get(`/admin/imports/${id}`)).data);
  beforeEach(() => setMockImportDelay(0));
  afterAll(() => setMockImportDelay(null));

  it('§13.B0 rows: a year outside 1900–2199 is DATE_OUT_OF_RANGE with the server\'s words; a date that does not exist stays INVALID_DATE', async () => {
    const q = await upload('HOLIDAY', 'date,name,type\n26/01/2300,Far,FESTIVAL\n2026-02-30,Never,FESTIVAL\n2026-08-15,Independence Day,FESTIVAL\n');
    await job(q.id);
    const rows = z.array(importRowSchema).parse((await api.get(`/admin/imports/${q.id}/rows`)).data);
    expect(rows.map((r) => r.errors.map((e) => [e.column, e.code, e.code === 'DATE_OUT_OF_RANGE' ? e.message : '']))).toEqual([[['date', 'DATE_OUT_OF_RANGE', 'Use a year from 1900 to 2199']], [['date', 'INVALID_DATE', '']], []]);
    const emp = await upload('EMPLOYEE', `${header}\nIMP901,Year One,9833333391,,,,,,1850-04-01,FIELD_EMPLOYEE,\n`);
    await job(emp.id);
    const er = z.array(importRowSchema).parse((await api.get(`/admin/imports/${emp.id}/rows`)).data);
    expect(er[0].errors).toEqual([{ column: 'joining_date', code: 'DATE_OUT_OF_RANGE', message: 'Use a year from 1900 to 2199' }]);
  });
  it('upload → QUEUED → PREVIEW_READY; partial commit → DONE; error report; idempotent re-import (UPDATED / UNCHANGED)', async () => {
    const csv = `${header}\nIMP001,Import One,9833333331,,SALES,,,,01/04/2026,FIELD_EMPLOYEE,\nIMP002,Import Two,123,,,,,,,FIELD_EMPLOYEE,\n`;
    const q = await upload('EMPLOYEE', csv);
    expect(q.status).toBe('QUEUED');
    expect(await job(q.id)).toMatchObject({ status: 'PREVIEW_READY', totalRows: 2, validRows: 1, invalidRows: 1 });
    const rows = z.array(importRowSchema).parse((await api.get(`/admin/imports/${q.id}/rows`, { query: { status: 'INVALID' } })).data);
    expect(rows[0]).toMatchObject({ rowNo: 3, status: 'INVALID' });
    expect(rows[0].errors[0]).toMatchObject({ column: 'mobile', code: 'INVALID_MOBILE' });
    await api.post(`/admin/imports/${q.id}/commit`, { partial: true });
    expect(await job(q.id)).toMatchObject({ status: 'DONE', createdCount: 1 });
    expect(await fail(api.post(`/admin/imports/${q.id}/commit`, {}))).toMatchObject({ code: 'CONFLICT', status: 409 });
    const report = await api.get<{ blob: Blob }>(`/admin/imports/${q.id}/errors.csv`, { responseType: 'blob' });
    const lines = parseCsv(await (report.data as unknown as { blob: Blob }).blob.text());
    expect(lines[0].slice(0, 5)).toEqual(['row', 'key', 'column', 'code', 'message']);
    expect(lines[1].slice(0, 4)).toEqual(['3', 'IMP002', 'mobile', 'INVALID_MOBILE']);
    const again = await upload('EMPLOYEE', `${header}\nIMP001,Import One Renamed,9833333331,,,,,,,FIELD_EMPLOYEE,\n`, { mode: 'COMMIT' });
    expect(await job(again.id)).toMatchObject({ status: 'DONE', updatedCount: 1, createdCount: 0 });
    expect(mockTenantUsers('ten_nova').filter((u) => u.employeeCode === 'IMP001').map((u) => u.name)).toEqual(['Import One Renamed']);
    const same = await upload('EMPLOYEE', `${header}\nIMP001,Import One Renamed,9833333331,,,,,,,FIELD_EMPLOYEE,\n`, { mode: 'COMMIT' });
    expect(await job(same.id)).toMatchObject({ status: 'DONE', unchangedCount: 1 });
  });

  it('labels as headers; non-partial commit with invalid rows fails INVALID_ROWS; cancel; holiday template', async () => {
    const tpl = (await api.get('/admin/imports/templates/HOLIDAY')).data as { version: number; columns: { key: string; required: boolean }[] };
    expect(tpl.columns.filter((c) => c.required).map((c) => c.key)).toEqual(['date', 'name', 'type']);
    const q = await upload('HOLIDAY', `Date,Name,Type,Optional\n${new Date().getFullYear()}-12-24,Christmas Eve,COMPANY,yes\n2026-02-30,Bad,COMPANY,no\n`, { partial: 'false', mode: 'COMMIT' });
    expect(await job(q.id)).toMatchObject({ status: 'FAILED', error: 'INVALID_ROWS' });
    const c = await upload('HOLIDAY', `date,name,type\n${new Date().getFullYear()}-12-24,Christmas Eve,COMPANY\n`);
    await job(c.id);
    expect(importJobSchema.parse((await api.post(`/admin/imports/${c.id}/cancel`, {})).data).status).toBe('CANCELLED');
  });

  it('refuses a file whose columns do not match the template', async () => {
    const e = await fail(api.post('/admin/imports/CUSTOMER', csvBlob('foo,bar\n1,2\n'), { query: { fileName: 'x.csv' }, headers: { 'Content-Type': 'text/csv' } }));
    expect(e).toMatchObject({ code: 'IMPORT_TEMPLATE_MISMATCH', status: 400 });
    expect(e.details).toMatchObject({ unknownColumns: ['foo', 'bar'], missingColumns: ['customer_code', 'name'] });
  });
});

