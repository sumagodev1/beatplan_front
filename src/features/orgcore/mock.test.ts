/**
 * Phase 7 web: the in-browser mock of PHASE7_CONTRACT §1–§5 through the HTTP client, every answer parsed with the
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
import { installRbacMock } from '@/features/rbac/mock';
import { installPlatformMock, mockTenantUsers } from '@/features/platform/mock';
import { installHierarchyMock, mockTreeNodes } from '@/features/hierarchy/mock';
import { installStudioMock } from '@/features/studio/mock';
import { parseCsv } from '@/features/studio/csv';
import { installOrgCoreMock, mockOrgCoreState, setMockImportDelay } from './mock';
import {
  beatDetailSchema,
  boundaryCheckSchema,
  calendarSchema,
  customer360Schema,
  customerDetailSchema,
  customerRowSchema,
  dependentsPreviewSchema,
  duplicateReviewSchema,
  employeeDetailSchema,
  employeeRowSchema,
  employeeTerritoriesViewSchema,
  impactSchema,
  importJobSchema,
  importRowSchema,
  lifecycleResultSchema,
  orgSettingsSchema,
  teamMemberSchema,
  teamSchema,
  territoryNodeSchema,
} from './schemas';
import { REPORTING_TREE, TERRITORY_TREE } from '@/features/hierarchy/schemas';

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
const today = () => new Date().toISOString().slice(0, 10);

beforeAll(() => {
  usePlatform.setState(seedPlatform('SAMPLE'));
  useSession.setState({ tenantId: 'ten_nova' });
  const ws = getWs('ten_nova');
  caller = { tenantId: 'ten_nova', userId: ws.employees.find((e) => e.roleIds.includes('role_org_admin'))!.id };
});
beforeEach(() => {
  mockOrgCoreState().tenants = {};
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

  it('transfer: preview lists dependents; commit moves customers and keeps the old structure in history', async () => {
    const t = mockOrgCoreState();
    void t;
    const users = mockTenantUsers('ten_nova').filter((u) => u.status === 'ACTIVE' && u.id !== caller.userId);
    // A person who owns customers.
    const list = z.array(customerRowSchema).parse((await api.get('/admin/customers', { query: { pageSize: 100 } })).data);
    const owned = list.find((c) => c.assignedUserId && c.assignedUserId !== caller.userId)!;
    const person = owned.assignedUserId!;
    const other = users.find((u) => u.id !== person)!;
    const node = mockTreeNodes('ten_nova', REPORTING_TREE)[1];
    const preview = dependentsPreviewSchema.parse((await api.post(`/admin/employees/${person}/transfer/preview`, { toNodeId: node.id, effectiveFrom: today() })).data);
    const custGroup = preview.groups.find((g) => g.key === 'customers')!;
    expect(custGroup.count).toBeGreaterThan(0);
    expect(custGroup.options).toContain('MOVE_TO_USER');
    expect(await fail(api.post(`/admin/employees/${person}/transfer`, { toNodeId: node.id, effectiveFrom: today(), reassign: { customers: { option: 'MOVE_TO_USER' } }, reason: R }))).toMatchObject({ code: 'VALIDATION_FAILED' });
    const res = lifecycleResultSchema.parse((await api.post(`/admin/employees/${person}/transfer`, { toNodeId: node.id, effectiveFrom: today(), reassign: { customers: { option: 'MOVE_TO_USER', targetUserId: other.id } }, reason: R })).data);
    expect(res.moved?.customers).toBe(custGroup.count);
    expect(res.employee.transferHistory[0]).toMatchObject({ action: 'transfer', toValue: node.name, effectiveDate: today() });
    const moved = customerDetailSchema.parse((await api.get(`/admin/customers/${owned.id}`)).data);
    expect(moved.assignedUserId).toBe(other.id);
    const c360 = customer360Schema.parse((await api.get(`/admin/customers/${owned.id}/360`)).data);
    expect(c360.timeline.some((x) => x.title === 'reassigned')).toBe(true);
  });

  it('exit: ends placements and memberships, the person becomes EXITED', async () => {
    const person = mockTenantUsers('ten_nova').find((u) => u.status === 'ACTIVE' && u.id !== caller.userId)!;
    const preview = dependentsPreviewSchema.parse((await api.post(`/admin/employees/${person.id}/exit/preview`, { effectiveDate: today() })).data);
    expect(preview.groups.find((g) => g.key === 'placements')?.options).toEqual(['END']);
    const target = mockTenantUsers('ten_nova').find((u) => u.status === 'ACTIVE' && u.id !== person.id)!;
    const reassign = Object.fromEntries(preview.groups.map((g) => [g.key, { option: g.defaultOption, targetUserId: g.defaultOption === 'MOVE_TO_USER' ? target.id : null }]));
    const res = lifecycleResultSchema.parse((await api.post(`/admin/employees/${person.id}/exit`, { effectiveDate: today(), exitReasonCode: 'RESIGNED', reassign, reason: R })).data);
    expect(res.employee.status).toBe('EXITED');
    expect(res.employee.statusHistory[0]).toMatchObject({ action: 'status.exit', toValue: 'EXITED' });
    expect(await fail(api.post(`/admin/employees/${caller.userId}/exit`, { effectiveDate: today(), reassign: {}, reason: R }))).toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('customers (§4)', () => {
  const base = { name: 'Shree Ganesh Medical Stores', phone: '9822222222', lat: 18.52, lng: 73.85 };
  it('exact phone and fuzzy name within 200 m are suspected duplicates; override with a master reason records candidates', async () => {
    const a = customerDetailSchema.parse((await api.post('/admin/customers', base)).data);
    expect(a.code).toMatch(/^CUS-/);
    const byPhone = await fail(api.post('/admin/customers', { name: 'Totally different', phone: '+91 98222 22222' }));
    expect(byPhone).toMatchObject({ code: 'DUPLICATE_SUSPECTED', status: 409 });
    expect((byPhone.details as { candidates: { id: string; matchedOn: string[] }[] }).candidates[0]).toMatchObject({ id: a.id, matchedOn: ['PHONE'] });
    // ~150 m away, similar name → fuzzy; ~300 m away → not.
    const near = await fail(api.post('/admin/customers', { name: 'Shree Ganesh Medical Store', lat: 18.5213, lng: 73.85 }));
    expect((near.details as { candidates: { matchedOn: string[] }[] }).candidates[0].matchedOn).toEqual(['NAME_NEAR']);
    const far = customerDetailSchema.parse((await api.post('/admin/customers', { name: 'Shree Ganesh Medical Store', lat: 18.5228, lng: 73.85 })).data);
    expect(far.id).toBeTruthy();
    expect(await fail(api.post('/admin/customers', { ...base, phone: '9822222222', duplicateOverride: { reason: 'NOPE' } }))).toMatchObject({ code: 'VALIDATION_FAILED' });
    const b = customerDetailSchema.parse((await api.post('/admin/customers', { ...base, duplicateOverride: { reason: 'NEW_BRANCH' } })).data);
    const queue = z.array(duplicateReviewSchema).parse((await api.get('/admin/customers/duplicates')).data);
    expect(queue.find((d) => d.customerId === b.id)).toMatchObject({ candidateId: a.id, overrideReasonCode: 'NEW_BRANCH', status: 'OPEN' });
    const resolved = duplicateReviewSchema.parse((await api.post(`/admin/customers/duplicates/${queue.find((d) => d.customerId === b.id)!.id}/resolve`, { resolution: 'NOT_DUPLICATE', reason: R })).data);
    expect(resolved.status).toBe('NOT_DUPLICATE');
  });

  it('parent customers cannot loop; deactivation drops the customer from beats and future visits', async () => {
    const a = customerDetailSchema.parse((await api.post('/admin/customers', { name: 'Parent Co' })).data);
    const b = customerDetailSchema.parse((await api.post('/admin/customers', { name: 'Child Co', parentCustomerId: a.id })).data);
    expect(await fail(api.patch(`/admin/customers/${a.id}`, { parentCustomerId: b.id, version: a.version, reason: R }))).toMatchObject({ code: 'VALIDATION_FAILED' });
    const beat = beatDetailSchema.parse((await api.get('/admin/beats/' + z.array(z.object({ id: z.string() }).loose()).parse((await api.get('/admin/beats')).data)[0].id)).data);
    const member = beat.customers[0];
    const impact = impactSchema.parse((await api.post(`/admin/customers/${member.customerId}/deactivate/preview`, {})).data);
    expect(impact.beats).toBeGreaterThan(0);
    const cur = customerDetailSchema.parse((await api.get(`/admin/customers/${member.customerId}`)).data);
    const off = customerDetailSchema.parse((await api.post(`/admin/customers/${member.customerId}/deactivate`, { version: cur.version, reason: R })).data);
    expect(off.status).toBe('INACTIVE');
    expect(off.beats).toEqual([]);
  });
});

describe('beats (§5)', () => {
  it('a change that touches planned visits needs confirmation; the sequence is saved with history', async () => {
    const [row] = z.array(z.object({ id: z.string() }).loose()).parse((await api.get('/admin/beats')).data);
    const beat = beatDetailSchema.parse((await api.get(`/admin/beats/${row.id}`)).data);
    const ids = beat.customers.map((c) => c.customerId);
    const reversed = [...ids].reverse();
    const impact = impactSchema.parse((await api.post(`/admin/beats/${beat.id}/impact`, { op: 'SEQUENCE', customerIds: reversed })).data);
    expect(impact.futureVisits).toBeGreaterThan(0);
    const refused = await fail(api.put(`/admin/beats/${beat.id}/customers`, { customerIds: reversed, version: beat.version, reason: R, confirmImpact: false }));
    expect(refused).toMatchObject({ code: 'IMPACT_CONFIRMATION_REQUIRED', status: 409 });
    const saved = beatDetailSchema.parse((await api.put(`/admin/beats/${beat.id}/customers`, { customerIds: reversed, version: beat.version, reason: R, confirmImpact: true })).data);
    expect(saved.customers.map((c) => c.customerId)).toEqual(reversed);
    expect(saved.history[0].action).toBe('customers.changed');
    expect(await fail(api.put(`/admin/beats/${beat.id}/customers`, { customerIds: [ids[0], ids[0]], version: saved.version, reason: R, confirmImpact: true }))).toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('territory (§3)', () => {
  it('validates boundaries (self-intersection, closed rings) and saves a valid one with the node version', async () => {
    const [root] = z.array(territoryNodeSchema).parse((await api.get('/admin/territories/nodes')).data);
    const bow = { type: 'Polygon', coordinates: [[[73.8, 18.5], [73.9, 18.6], [73.9, 18.5], [73.8, 18.6], [73.8, 18.5]]] };
    const check = boundaryCheckSchema.parse((await api.post('/admin/territories/boundary/validate', { format: 'GEOJSON', content: JSON.stringify(bow) })).data);
    expect(check.valid).toBe(false);
    expect(check.issues.map((i) => i.code)).toContain('SELF_INTERSECTION');
    expect(await fail(api.put(`/admin/territories/nodes/${root.id}/boundary`, { boundary: bow, version: root.version, reason: R }))).toMatchObject({ code: 'VALIDATION_FAILED' });
    const square = { type: 'Polygon', coordinates: [[[73.8, 18.5], [73.9, 18.5], [73.9, 18.6], [73.8, 18.6], [73.8, 18.5]]] };
    const kml = `<?xml version="1.0"?><kml><Placemark><Polygon><outerBoundaryIs><LinearRing><coordinates>73.8,18.5 73.9,18.5 73.9,18.6 73.8,18.6 73.8,18.5</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark></kml>`;
    expect(boundaryCheckSchema.parse((await api.post('/admin/territories/boundary/validate', { format: 'KML', content: kml })).data)).toMatchObject({ valid: true, vertexCount: 4 });
    const saved = territoryNodeSchema.parse((await api.put(`/admin/territories/nodes/${root.id}/boundary`, { boundary: square, version: root.version, reason: R })).data);
    expect(saved.boundary).toEqual(square);
    expect(saved.version).toBe(root.version + 1);
    expect(mockTreeNodes('ten_nova', TERRITORY_TREE).length).toBeGreaterThan(0);
  });

  it('geofence radius must be 50–5,000 m', async () => {
    const [root] = z.array(territoryNodeSchema).parse((await api.get('/admin/territories/nodes')).data);
    expect(await fail(api.post('/admin/geofences', { name: 'Too small', kind: 'CIRCLE', center: { lat: 18.5, lng: 73.8 }, radiusM: 20, nodeId: root.id, reason: R }))).toMatchObject({ code: 'VALIDATION_FAILED' });
    const g = (await api.post('/admin/geofences', { name: 'Office', kind: 'CIRCLE', center: { lat: 18.5, lng: 73.8 }, radiusM: 200, nodeId: root.id, reason: R })).data as { targetName: string };
    expect(g.targetName).toBe(root.name);
  });
});

describe('imports (shared framework, §11.1)', () => {
  const header = 'employee_code,name,mobile,email,department,designation,grade,employment_type,joining_date,roles,territory_code';
  const csvBlob = (text: string) => new Blob([text], { type: 'text/csv' });
  const upload = async (kind: string, text: string, q: Record<string, string> = {}) => importJobSchema.parse((await api.post(`/admin/imports/${kind}`, csvBlob(text), { query: { fileName: 'file.csv', ...q }, headers: { 'Content-Type': 'text/csv' } })).data);
  const job = async (id: string) => importJobSchema.parse((await api.get(`/admin/imports/${id}`)).data);
  beforeEach(() => setMockImportDelay(0));
  afterAll(() => setMockImportDelay(null));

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
    expect(e.details).toMatchObject({ unknownColumns: ['foo', 'bar'], missingColumns: ['name'] });
  });
});

