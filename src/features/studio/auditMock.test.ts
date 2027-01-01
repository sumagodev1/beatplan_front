/**
 * PHASE6_CONTRACT §11.9 in the in-browser mock (it mirrors the server): master values for any signed-in user,
 * `/me/terminology` with the config version, auto-numbering (numbers, READ_ONLY AUTO_NUMBER, save errors), `$ctx`
 * roles / channel on writes, state entry / exit actions, the approval level limit (409 QUOTA_EXCEEDED).
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHttpClient, createMockServer } from '@/api';
import { seedPlatform } from '@/data/seed/platform';
import { usePlatform } from '@/store/platform';
import { useSession } from '@/store/session';
import { getWs } from '@/store/workspaces';
import { authzOf, installRbacMock, mockRbacState, mockRolesOf } from '@/features/rbac/mock';
import { installPlatformMock } from '@/features/platform/mock';
import { installHierarchyMock } from '@/features/hierarchy/mock';
import { installStudioMock, mockStudioState } from './mock';
import { entityDetailSchema, entityRecordSchema, masterOptionsSchema, meTerminologySchema, ruleDetailSchema, terminologySchema, workflowDetailSchema } from './schemas';
import type { FormSchema } from '@/features/forms/engine';

const server = createMockServer();
const api = createHttpClient({ baseUrl: '/api/v1', fetch: server.fetch, maxRetries: 0, defaultHeaders: { 'X-App-Platform': 'web' } });
let caller = { tenantId: 'ten_nova', userId: '' };
const auth = { tenantCaller: () => ({ ...caller, viaToken: false }) };
installRbacMock(server, auth, { persist: false });
installPlatformMock(server, { platformCaller: () => null, adminTenant: () => caller.tenantId }, { persist: false });
installHierarchyMock(server, auth, { persist: false });
installStudioMock(server, auth, { persist: false });

async function fail(p: Promise<unknown>): Promise<{ code: string; status: number; details?: unknown }> {
  try {
    await p;
  } catch (e) {
    return e as { code: string; status: number; details?: unknown };
  }
  throw new Error('expected the request to fail');
}
const R = 'unit test reason';
const S = '/admin/studio';
const L = (en: string) => ({ en });
let admin = '';
let other = '';
function grant(userId: string, keys: string[]) {
  const ids = new Set(mockRolesOf('ten_nova', userId).map((r) => r.id));
  for (const r of mockRbacState().tenants.ten_nova.roles.filter((x) => ids.has(x.id))) r.permissionKeys = [...new Set([...r.permissionKeys, ...keys])];
}

beforeAll(() => {
  usePlatform.setState(seedPlatform('SAMPLE'));
  useSession.setState({ tenantId: 'ten_nova' });
  const ws = getWs('ten_nova');
  admin = ws.employees.find((e) => e.roleIds.includes('role_org_admin'))!.id;
  other = ws.employees.find((e) => e.id !== admin && e.status === 'ACTIVE' && !e.roleIds.includes('role_org_admin'))!.id;
});
beforeEach(() => {
  mockStudioState().tenants = {};
  caller = { tenantId: 'ten_nova', userId: admin };
});

async function entity(key: string, schema: FormSchema, extra: Record<string, unknown> = {}) {
  const e = entityDetailSchema.parse((await api.post(`${S}/entities`, { key, labels: L('Asset'), pluralLabels: L('Assets'), reason: R })).data);
  const d = entityDetailSchema.parse((await api.patch(`${S}/entities/${key}`, { definition: { schema, ...extra }, version: e.version, reason: R })).data);
  await api.post(`${S}/entities/${key}/publish`, { version: d.version, reason: R });
  grant(admin, ['view', 'create', 'update'].map((a) => `entity.${key}.${a}`));
}

describe('§11.9.1 master values for any signed-in user', () => {
  it('a person without masters.list.* reads the active values; filters only on dependent lists', async () => {
    caller = { tenantId: 'ten_nova', userId: other };
    expect(authzOf('ten_nova', other).permissions).not.toContain('masters.list.view');
    expect((await fail(api.get('/admin/masters/customer_category/values'))).status).toBe(403);
    const o = masterOptionsSchema.parse((await api.get('/masters/customer_category/values')).data);
    expect(o.listKey).toBe('customer_category');
    expect(o.values.map((v) => v.code)).toEqual(expect.arrayContaining(['A', 'B', 'C']));
    expect(o.values.every((v) => v.parentCode === null)).toBe(true);
    const bad = await fail(api.get('/masters/customer_category/values', { query: { parentCode: 'X' } }));
    expect(bad).toMatchObject({ status: 400, code: 'VALIDATION_FAILED', details: [{ path: 'parentCode', code: 'NOT_ALLOWED' }] });
    expect((await fail(api.get('/masters/no_such_list/values'))).status).toBe(404);
    expect((await fail(api.get('/masters/customer_category/values', { query: { includeInactive: 'true' } }))).status).toBe(400);
  });
});

describe('§11.9.2 /me/terminology', () => {
  it('any signed-in person gets the effective terms; a terminology save moves the config version', async () => {
    caller = { tenantId: 'ten_nova', userId: other };
    const before = meTerminologySchema.parse((await api.get('/me/terminology', { query: { lang: 'en' } })).data);
    expect(before.language).toBe('en');
    expect(typeof before.terms.customer).toBe('string');
    expect((await fail(api.get('/me/terminology', { query: { lang: 'fr' } }))).status).toBe(400);
    caller = { tenantId: 'ten_nova', userId: admin };
    const cur = terminologySchema.parse((await api.get('/admin/terminology')).data);
    await api.put('/admin/terminology', { terms: { customer: { en: 'Clinic', hi: 'क्लिनिक' } }, version: cur.version, reason: R });
    caller = { tenantId: 'ten_nova', userId: other };
    const after = meTerminologySchema.parse((await api.get('/me/terminology', { query: { lang: 'hi' } })).data);
    expect(after.configVersion).toBeGreaterThan(before.configVersion);
    expect(after.version).toBeGreaterThan(before.version);
    expect(after.terms.customer).toBe('क्लिनिक');
    expect(after.labels?.customer?.en).toBe('Clinic');
  });

  it("P11-B225: the organization's own word wins, also one typed only in English; what is stored stays as typed", async () => {
    caller = { tenantId: 'ten_nova', userId: admin };
    const words = async (lang: string) => meTerminologySchema.parse((await api.get('/me/terminology', { query: { lang } })).data);
    const stored = async () => terminologySchema.parse((await api.get('/admin/terminology')).data);
    const put = async (terms: unknown) => api.put('/admin/terminology', { terms, version: (await stored()).version, reason: R });
    await put({ customer: { en: 'Clinic' }, visit: { mr: 'फेरी' } });
    const term = (await stored()).terms.find((x) => x.key === 'customer')!;
    expect(term.labels).toEqual({ en: 'Clinic' });
    expect(term.effective).toEqual({ en: 'Clinic', hi: 'Clinic', mr: 'Clinic' });
    const visit = (await stored()).terms.find((x) => x.key === 'visit')!;
    expect(visit.effective).toEqual({ ...visit.defaultLabels, mr: 'फेरी' });
    for (const lang of ['hi', 'mr']) {
      const mine = await words(lang);
      expect(mine.terms.customer).toBe('Clinic');
      expect(mine.labels?.customer).toEqual({ en: 'Clinic', hi: 'Clinic', mr: 'Clinic' });
    }
    expect((await words('hi')).terms.visit).toBe(visit.defaultLabels.hi);
    await put({});
    expect((await words('hi')).terms.customer).toBe(term.defaultLabels.hi);
  });
});

describe('§11.9.3 auto-numbering', () => {
  const schema: FormSchema = { schemaVersion: 1, fields: [{ key: 'assetNo', type: 'text', labels: L('Asset no.') }, { key: 'name', type: 'text', labels: L('Name'), required: true }] };
  it('save errors use the server codes', async () => {
    const e = entityDetailSchema.parse((await api.post(`${S}/entities`, { key: 'asset', labels: L('Asset'), pluralLabels: L('Assets'), reason: R })).data);
    const bad = await fail(api.patch(`${S}/entities/asset`, { definition: { schema, autoNumber: { field: 'name', pattern: 'A-{SEQ}', reset: 'YEARLY' } }, version: e.version, reason: R }));
    expect(bad.status).toBe(400);
    expect((bad.details as { path: string; code: string }[]).map((d) => `${d.path}:${d.code}`)).toEqual(['definition.autoNumber.reset:RESET_NEEDS_PERIOD', 'definition.autoNumber.field:NOT_AUTO_NUMBERABLE']);
  });
  it('numbers records on create, refuses a client value (READ_ONLY AUTO_NUMBER), keeps it on edit', async () => {
    await entity('asset', schema, { autoNumber: { field: 'assetNo', pattern: '{PREFIX}-{YYYY}-{SEQ:5}', prefix: 'AST', reset: 'YEARLY' } });
    const year = new Date().toISOString().slice(0, 4);
    const r1 = entityRecordSchema.parse((await api.post('/entities/asset/records', { data: { name: 'Laptop' } })).data);
    const r2 = entityRecordSchema.parse((await api.post('/entities/asset/records', { data: { name: 'Van' } })).data);
    expect([r1.data.assetNo, r2.data.assetNo]).toEqual([`AST-${year}-00001`, `AST-${year}-00002`]);
    const typed = await fail(api.post('/entities/asset/records', { data: { name: 'X', assetNo: 'MINE-1' } }));
    expect(typed).toMatchObject({ status: 400, details: [{ path: 'assetNo', code: 'READ_ONLY', params: { reason: 'AUTO_NUMBER' } }] });
    const same = entityRecordSchema.parse((await api.patch(`/entities/asset/records/${r1.id}`, { data: { name: 'Laptop 2', assetNo: r1.data.assetNo }, version: r1.version })).data);
    expect(same.data).toMatchObject({ name: 'Laptop 2', assetNo: `AST-${year}-00001` });
    const changed = await fail(api.patch(`/entities/asset/records/${r1.id}`, { data: { assetNo: 'X-1' }, version: same.version }));
    expect(changed).toMatchObject({ status: 400, details: [{ path: 'assetNo', code: 'READ_ONLY', params: { reason: 'AUTO_NUMBER' } }] });
  });
});

describe('§11.9.4 $ctx on writes', () => {
  it('a field shown only on mobile is dropped from a web create; a field hidden from the caller keeps its stored value', async () => {
    const schema: FormSchema = {
      schemaVersion: 1,
      fields: [
        { key: 'name', type: 'text', labels: L('Name'), required: true },
        { key: 'gps', type: 'text', labels: L('GPS note'), visibleIf: { '==': [{ var: '$ctx.channel' }, 'MOBILE'] } },
      ],
    };
    await entity('asset', schema);
    const r = entityRecordSchema.parse((await api.post('/entities/asset/records', { data: { name: 'A', gps: 'x' } })).data);
    expect(r.data).toEqual({ name: 'A' });
    // the record got a value from the phone; a web edit (field hidden on both sides) keeps it
    mockStudioState().tenants.ten_nova.records.find((x) => x.id === r.id)!.data.gps = 'from phone';
    const u = entityRecordSchema.parse((await api.patch(`/entities/asset/records/${r.id}`, { data: { name: 'B' }, version: r.version })).data);
    expect(u.data).toEqual({ name: 'B', gps: 'from phone' });
  });
});

describe('§11.9.6 state entry / exit actions', () => {
  it('are stored with the strict side-effect types; a webhook is refused', async () => {
    const states = [
      { code: 'OPEN', labels: L('Open'), category: 'OPEN', initial: true, onExit: [{ type: 'notify', config: { to: 'OWNER', template: 'workflow.state_changed' } }] },
      { code: 'DONE', labels: L('Done'), category: 'DONE', terminal: true, onEnter: [{ type: 'createTask', config: { title: 'Archive it', assignTo: 'MANAGER' } }] },
    ];
    const transitions = [{ from: 'OPEN', to: 'DONE', action: 'finish' }];
    const w = workflowDetailSchema.parse((await api.post(`${S}/workflows`, { key: 'flow_a', labels: L('Flow'), definition: { states, transitions }, reason: R })).data);
    expect(w.draft?.states[0].onExit?.[0].type).toBe('notify');
    expect(w.draft?.states[1].onEnter?.[0].config).toEqual({ title: 'Archive it', assignTo: 'MANAGER' });
    const hook = await fail(api.patch(`${S}/workflows/flow_a`, { definition: { states: [{ ...states[0], onEnter: [{ type: 'webhook', config: { endpointId: 'x' } }] }, states[1]], transitions }, version: w.version, reason: R }));
    expect(hook).toMatchObject({ status: 400, details: [{ path: 'definition.states.0.onEnter.0', code: 'WEBHOOK_NOT_AVAILABLE' }] });
  });
});

describe('§11.9.5 approval levels', () => {
  it('more steps than the plan allows → 409 QUOTA_EXCEEDED max_approval_levels; more than 15 → 400', async () => {
    await entity('asset', { schemaVersion: 1, fields: [{ key: 'name', type: 'text', labels: L('Name') }] });
    const step = { route: { type: 'LEVELS_UP', levels: 1 }, mode: 'ANY', escalation: 'NEXT_LEVEL' };
    const def = (n: number) => ({ triggerActions: ['submit'], steps: Array.from({ length: n }, () => step) });
    const r = ruleDetailSchema.parse((await api.post(`${S}/approval-rules`, { key: 'r1', labels: L('Rule'), entityKey: 'asset', definition: def(5), reason: R })).data);
    const six = await fail(api.patch(`${S}/approval-rules/r1`, { definition: def(6), version: r.version, reason: R }));
    expect(six).toMatchObject({ status: 409, code: 'QUOTA_EXCEEDED', details: { key: 'max_approval_levels', limit: 5, used: 6, path: 'definition.steps' } });
    expect((await fail(api.patch(`${S}/approval-rules/r1`, { definition: def(16), version: r.version, reason: R }))).status).toBe(400);
  });
});

describe('§11.8 records export takes the list query', () => {
  it('search / state / sort / order apply; no sort → creation order; a bad sort is the list error', async () => {
    await entity('gauge', { schemaVersion: 1, fields: [{ key: 'name', type: 'text', labels: L('Name') }, { key: 'reading', type: 'number', labels: L('Reading') }] } as FormSchema);
    grant(admin, ['entity.gauge.export']);
    for (const [name, reading] of [['Boiler', 7], ['Pump', 3], ['Boiler annex', 12]] as const) await api.post('/entities/gauge/records', { data: { name, reading } });
    const csv = async (query: Record<string, string>) => {
      const res = await api.get('/entities/gauge/records/export.csv', { query, responseType: 'blob' });
      const text = (await (res.data as { blob: Blob }).blob.text()).replace(/^\uFEFF/, '');
      return text.trim().split('\n').slice(1).map((l) => l.split(','));
    };
    const nameCol = (rows: string[][]) => rows.map((r) => r.find((c) => /Boiler|Pump/.test(c)));
    // no sort: creation order (ties within one millisecond by id), whatever the list shows
    const created = entityRecordSchema.array().parse((await api.get('/entities/gauge/records', { query: { sort: 'createdAt', order: 'asc' } })).data);
    expect((await csv({})).map((r) => r[0])).toEqual([...created].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)).map((r) => r.id));
    expect(nameCol(await csv({ sort: 'reading', order: 'desc' }))).toEqual(['Boiler annex', 'Boiler', 'Pump']);
    expect(nameCol(await csv({ search: 'boiler', sort: 'reading', order: 'asc' }))).toEqual(['Boiler', 'Boiler annex']);
    expect(await fail(api.get('/entities/gauge/records/export.csv', { query: { sort: 'nope' }, responseType: 'blob' }))).toMatchObject({ status: 400 });
  });
});
