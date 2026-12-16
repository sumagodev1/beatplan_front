/**
 * Phase 6 client code review, mock side (docs/generated/PHASE6_CODE_REVIEW_CLIENTS.md): the in-browser mock follows
 * the server on `today` (organization day, H1), the transition check order and scope per permission (M4, §11.5 /
 * §11.8.3), all approval steps resolved at submit and stuck requests cancelled (M4, §11.8.4), the inbox count (M8).
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHttpClient, createMockServer } from '@/api';
import { seedPlatform } from '@/data/seed/platform';
import { usePlatform } from '@/store/platform';
import { useSession } from '@/store/session';
import { getWs } from '@/store/workspaces';
import { setOrgTimeZone, setServerTimeZone } from '@/lib/time';
import * as rbacMock from '@/features/rbac/mock';
import { installPlatformMock } from '@/features/platform/mock';
import { installHierarchyMock } from '@/features/hierarchy/mock';
import { installStudioMock, mockStudioState, setMockStudioNow } from './mock';
import { approvalRequestDetailSchema, entityDetailSchema, entityRecordSchema, ruleDetailSchema, transitionResultSchema, workflowDetailSchema } from './schemas';
import type { FormSchema } from '@/features/forms/engine';

/** Scope override for one permission key (the rest is the real RBAC mock): `null` = no override. */
const scopeOverride: { key: string | null; users: Set<string> } = { key: null, users: new Set() };
vi.mock('@/features/rbac/mock', async (orig) => {
  const real = await orig<typeof import('@/features/rbac/mock')>();
  return {
    ...real,
    mockVisibleUsers: (tenantId: string, actorId: string, permission: string | readonly string[]) =>
      scopeOverride.key && permission === scopeOverride.key ? scopeOverride.users : real.mockVisibleUsers(tenantId, actorId, permission),
  };
});

const server = createMockServer();
const api = createHttpClient({ baseUrl: '/api/v1', fetch: server.fetch, maxRetries: 0, defaultHeaders: { 'X-App-Platform': 'web' } });
let caller = { tenantId: 'ten_nova', userId: '' };
const auth = { tenantCaller: () => ({ ...caller, viaToken: false }) };
rbacMock.installRbacMock(server, auth, { persist: false });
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
const ACT = 'approval.request.act';
let admin = '';
let fieldUser = '';
let noAct = '';
function grant(userId: string, keys: string[]) {
  const ids = new Set(rbacMock.mockRolesOf('ten_nova', userId).map((r) => r.id));
  for (const r of rbacMock.mockRbacState().tenants.ten_nova.roles.filter((x) => ids.has(x.id))) r.permissionKeys = [...new Set([...r.permissionKeys, ...keys])];
}

beforeAll(() => {
  usePlatform.setState(seedPlatform('SAMPLE'));
  useSession.setState({ tenantId: 'ten_nova' });
  const ws = getWs('ten_nova');
  admin = ws.employees.find((e) => e.roleIds.includes('role_org_admin'))!.id;
  const others = ws.employees.filter((e) => e.id !== admin && e.status === 'ACTIVE' && !e.roleIds.includes('role_org_admin'));
  fieldUser = others[0].id;
  noAct = others.find((e) => e.id !== fieldUser && !rbacMock.authzOf('ten_nova', e.id).permissions.includes(ACT))!.id;
});
beforeEach(() => {
  mockStudioState().tenants = {};
  caller = { tenantId: 'ten_nova', userId: admin };
});
afterEach(() => {
  setMockStudioNow(null);
  setServerTimeZone(null);
  setOrgTimeZone(null);
  scopeOverride.key = null;
});

async function entity(key: string, schema: FormSchema, workflowKey?: string) {
  const e = entityDetailSchema.parse((await api.post(`${S}/entities`, { key, labels: L('Thing'), pluralLabels: L('Things'), reason: R })).data);
  const d = entityDetailSchema.parse((await api.patch(`${S}/entities/${key}`, { definition: { schema, ...(workflowKey ? { workflowKey } : {}) }, version: e.version, reason: R })).data);
  await api.post(`${S}/entities/${key}/publish`, { version: d.version, reason: R });
  grant(admin, ['view', 'create', 'update'].map((a) => `entity.${key}.${a}`));
}
async function workflow(key: string, transitions: Record<string, unknown>[]) {
  const definition = {
    states: [
      { code: 'NEW', labels: L('New'), category: 'OPEN', initial: true },
      { code: 'DONE', labels: L('Done'), category: 'DONE', terminal: true },
    ],
    transitions,
  };
  const wf = workflowDetailSchema.parse((await api.post(`${S}/workflows`, { key, labels: L('Flow'), definition, reason: R })).data);
  await api.post(`${S}/workflows/${key}/publish`, { version: wf.version, reason: R });
}
async function rule(key: string, entityKey: string, steps: unknown[]) {
  const d = ruleDetailSchema.parse((await api.post(`${S}/approval-rules`, { key, labels: L('Rule'), entityKey, reason: R, definition: { triggerActions: ['finish'], steps } })).data);
  return ruleDetailSchema.parse((await api.post(`${S}/approval-rules/${key}/publish`, { version: d.version, reason: R })).data);
}
const SIMPLE: FormSchema = { schemaVersion: 1, fields: [{ key: 'name', type: 'text', labels: L('Name') }] };

describe('H1: the mock evaluates today on the organization day', () => {
  it('a today-bound requiredIf at 23:00 UTC for an Asia/Kolkata organization', async () => {
    const schema: FormSchema = { schemaVersion: 1, fields: [{ key: 'name', type: 'text' }, { key: 'note', type: 'text', requiredIf: { '==': [{ today: [] }, '2026-12-17'] } }] };
    await entity('thing', schema);
    setMockStudioNow(() => new Date('2026-12-16T23:00:00.000Z'));
    setServerTimeZone('Asia/Kolkata');
    expect(await fail(api.post('/entities/thing/records', { data: { name: 'a' } }))).toMatchObject({ status: 400, details: [{ path: 'note', code: 'REQUIRED' }] });
    // the UTC day (16 Dec) would not require it
    setServerTimeZone('UTC');
    expect(entityRecordSchema.parse((await api.post('/entities/thing/records', { data: { name: 'a' } })).data).data).toEqual({ name: 'a' });
  });
});

describe('M4: transitions in the server order, scope per permission', () => {
  it('a record the caller cannot see answers 404 before an operationId replay is looked up', async () => {
    await workflow('flow', [{ from: 'NEW', to: 'DONE', action: 'finish' }]);
    await entity('thing', SIMPLE, 'flow');
    const rec = entityRecordSchema.parse((await api.post('/entities/thing/records', { data: { name: 'a' } })).data);
    const op = crypto.randomUUID();
    await api.post(`/entities/thing/records/${rec.id}/transitions`, { transition: 'finish', operationId: op, version: rec.version });
    grant(fieldUser, ['entity.thing.view', 'entity.thing.update']);
    caller = { tenantId: 'ten_nova', userId: fieldUser };
    scopeOverride.key = 'entity.thing.view';
    scopeOverride.users = new Set([fieldUser]);
    expect(await fail(api.post(`/entities/thing/records/${rec.id}/transitions`, { transition: 'finish', operationId: op, version: rec.version }))).toMatchObject({ status: 404 });
  });

  it('the scope of the permission the transition uses must cover the record (OUT_OF_SCOPE), also for listed permissions', async () => {
    // the generated permission exists once the entity is published; then the workflow may list it
    await entity('thing', SIMPLE);
    await workflow('flow', [{ from: 'NEW', to: 'DONE', action: 'finish', permissions: ['entity.thing.update'] }]);
    const cur = entityDetailSchema.parse((await api.get(`${S}/entities/thing`)).data);
    const d = entityDetailSchema.parse((await api.patch(`${S}/entities/thing`, { definition: { schema: SIMPLE, workflowKey: 'flow' }, version: cur.version, reason: R })).data);
    await api.post(`${S}/entities/thing/publish`, { version: d.version, reason: R });
    const rec = entityRecordSchema.parse((await api.post('/entities/thing/records', { data: { name: 'a' } })).data);
    scopeOverride.key = 'entity.thing.update';
    scopeOverride.users = new Set(['someone-else']);
    const view = await api.get(`/entities/thing/records/${rec.id}/workflow`);
    expect((view.data as { available: unknown[] }).available).toEqual([]);
    expect(await fail(api.post(`/entities/thing/records/${rec.id}/transitions`, { transition: 'finish', operationId: crypto.randomUUID(), version: rec.version }))).toMatchObject({ status: 403, code: 'FORBIDDEN', details: { reason: 'OUT_OF_SCOPE' } });
    scopeOverride.key = null;
    expect(transitionResultSchema.parse((await api.post(`/entities/thing/records/${rec.id}/transitions`, { transition: 'finish', operationId: crypto.randomUUID(), version: rec.version })).data).outcome).toBe('APPLIED');
  });
});

describe('M4: approvals — every step resolved at submit, stuck requests cancelled', () => {
  async function setup() {
    await workflow('flow', [{ from: 'NEW', to: 'DONE', action: 'finish' }]);
    await entity('thing', SIMPLE, 'flow');
    // nobody is a fallback approver: an empty step stays empty
    mockStudioState().tenants.ten_nova.approvalSettings = { fallbackRoleKeys: ['NO_SUCH_ROLE'], version: 1, updatedAt: null };
    grant(fieldUser, ['entity.thing.view', 'entity.thing.create', 'entity.thing.update']);
  }

  it('a later step nobody may decide → 409 NO_APPROVER with its stepIndex, nothing created', async () => {
    await setup();
    await rule('two_steps', 'thing', [{ route: { type: 'USERS', userIds: [admin] } }, { route: { type: 'USERS', userIds: [noAct] } }]);
    caller = { tenantId: 'ten_nova', userId: fieldUser };
    const rec = entityRecordSchema.parse((await api.post('/entities/thing/records', { data: { name: 'a' } })).data);
    expect(await fail(api.post(`/entities/thing/records/${rec.id}/transitions`, { transition: 'finish', operationId: crypto.randomUUID(), version: rec.version }))).toMatchObject({
      status: 409,
      code: 'CONFLICT',
      details: { reason: 'NO_APPROVER', ruleKey: 'two_steps', stepIndex: 1 },
    });
    expect(mockStudioState().tenants.ten_nova.requests).toEqual([]);
  });

  it('a step that turns out empty when it starts → the request is CANCELLED (NO_APPROVER), audited, the record is free', async () => {
    await setup();
    await rule('two_steps', 'thing', [{ route: { type: 'USERS', userIds: [admin] } }, { route: { type: 'USERS', userIds: [admin] } }]);
    caller = { tenantId: 'ten_nova', userId: fieldUser };
    const rec = entityRecordSchema.parse((await api.post('/entities/thing/records', { data: { name: 'a' } })).data);
    const tr = transitionResultSchema.parse((await api.post(`/entities/thing/records/${rec.id}/transitions`, { transition: 'finish', operationId: crypto.randomUUID(), version: rec.version })).data);
    expect(tr.outcome).toBe('PENDING_APPROVAL');
    const reqId = tr.log.approvalRequestId!;
    // the people of step 2 can no longer decide by the time it starts (their route changed under the request)
    const stored = mockStudioState().tenants.ten_nova.rules.find((x) => x.key === 'two_steps')!;
    for (const v of stored.versions) (v.body.steps[1].route as { userIds: string[] }).userIds = [noAct];
    caller = { tenantId: 'ten_nova', userId: admin };
    const d0 = approvalRequestDetailSchema.parse((await api.get(`/approvals/requests/${reqId}`)).data);
    await api.post(`/approvals/requests/${reqId}/actions`, { action: 'APPROVE', operationId: crypto.randomUUID(), version: d0.version });
    const d1 = approvalRequestDetailSchema.parse((await api.get(`/approvals/requests/${reqId}`)).data);
    expect(d1.status).toBe('CANCELLED');
    expect(d1.history.find((h) => h.action === 'CANCEL')).toMatchObject({ details: { reason: 'NO_APPROVER', stepIndex: 1 } });
    const r1 = entityRecordSchema.parse((await api.get(`/entities/thing/records/${rec.id}`)).data);
    expect(r1).toMatchObject({ stateKey: 'NEW', pendingApprovalRequestId: null });
    const audit = (rbacMock.mockRbacState().tenants.ten_nova as { audit?: { action: string; entityId: string | null }[] }).audit ?? [];
    expect(audit.some((a) => a.action === 'approval.stuck' && a.entityId === reqId)).toBe(true);
  });
});

describe('M8: inbox count for the badge', () => {
  it('counts the requests waiting for me; refused without approval.inbox.view', async () => {
    await workflow('flow', [{ from: 'NEW', to: 'DONE', action: 'finish' }]);
    await entity('thing', SIMPLE, 'flow');
    grant(fieldUser, ['entity.thing.view', 'entity.thing.create', 'entity.thing.update']);
    await rule('one_step', 'thing', [{ route: { type: 'USERS', userIds: [admin] } }]);
    caller = { tenantId: 'ten_nova', userId: fieldUser };
    const rec = entityRecordSchema.parse((await api.post('/entities/thing/records', { data: { name: 'a' } })).data);
    await api.post(`/entities/thing/records/${rec.id}/transitions`, { transition: 'finish', operationId: crypto.randomUUID(), version: rec.version });
    caller = { tenantId: 'ten_nova', userId: admin };
    expect((await api.get('/approvals/inbox/count')).data).toEqual({ mine: 1, delegated: 0, overdue: 0 });
    caller = { tenantId: 'ten_nova', userId: noAct };
    if (!rbacMock.authzOf('ten_nova', noAct).permissions.includes('approval.inbox.view')) expect((await fail(api.get('/approvals/inbox/count'))).status).toBe(403);
  });
});
