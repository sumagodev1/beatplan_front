/**
 * Phase 6 exit criterion at the mock level (PHASE6_CONTRACT §2–§5): define an Asset entity, a form, a 3-state
 * workflow and an amount-based approval rule, create a record, submit it, approve it — every answer parsed with the
 * screens' zod schemas; plus the rule tester and the refusals on the way (evidence, version, self approval).
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createHttpClient, createMockServer } from '@/api';
import { seedPlatform } from '@/data/seed/platform';
import { usePlatform } from '@/store/platform';
import { useSession } from '@/store/session';
import { getWs } from '@/store/workspaces';
import { authzOf as mockAuthzOf, installRbacMock, mockRbacState, mockRolesOf } from '@/features/rbac/mock';
import { installPlatformMock } from '@/features/platform/mock';
import { installHierarchyMock, mockReportingChain } from '@/features/hierarchy/mock';
import { installStudioMock, mockStudioState } from './mock';
import {
  approvalRequestDetailSchema,
  approvalRequestSchema,
  approvalRuleSchema,
  entityDefSchema,
  entityRecordSchema,
  entityRuntimeSchema,
  formDefSchema,
  publishPreviewSchema,
  recordDetailSchema,
  ruleTestResultSchema,
  transitionResultSchema,
  workflowDefSchema,
} from './schemas';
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
let admin = '';
let fieldUser = '';
let manager = '';
const L = (en: string) => ({ en });

const ASSET_SCHEMA: FormSchema = {
  schemaVersion: 1,
  fields: [
    { key: 'assetTag', type: 'text', labels: L('Asset tag'), required: true, unique: true, regex: '[A-Z]{2}-[0-9]{4}' },
    { key: 'name', type: 'text', labels: L('Name'), required: true },
    { key: 'category', type: 'dropdown', labels: L('Category'), options: [{ value: 'IT', labels: L('IT') }, { value: 'VEHICLE', labels: L('Vehicle') }] },
    { key: 'registration', type: 'text', labels: L('Registration no.'), visibleIf: { '==': [{ var: 'category' }, 'VEHICLE'] }, requiredIf: { '==': [{ var: 'category' }, 'VEHICLE'] } },
    { key: 'amount', type: 'currency', labels: L('Purchase value'), required: true, min: 0 },
  ],
};

async function defineAsset() {
  try {
    await defineAssetSteps();
  } catch (e) {
    throw new Error(`define failed: ${(e as Error).message} ${JSON.stringify((e as { details?: unknown }).details)}`, { cause: e });
  }
}
async function defineAssetSteps() {
  caller = { tenantId: 'ten_nova', userId: admin };

  const e0 = entityDefSchema.parse((await api.post(`${S}/entities`, { key: 'asset', labels: { singular: L('Asset'), plural: L('Assets') }, reason: R })).data);
  expect(e0.status).toBe('DRAFT');
  const wf = workflowDefSchema.parse(
    (await api.post(`${S}/workflows`, { key: 'asset_flow', labels: L('Asset flow'), entityKey: 'asset', reason: R })).data,
  );
  const body = {
    states: [
      { key: 'DRAFT', labels: L('Draft'), color: '#64748b', category: 'OPEN', initial: true, terminal: false },
      { key: 'SUBMITTED', labels: L('Submitted'), color: '#2563eb', category: 'IN_PROGRESS', initial: false, terminal: false },
      { key: 'ACTIVE', labels: L('Active'), color: '#16a34a', category: 'DONE', initial: false, terminal: true },
    ],
    transitions: [
      { key: 'submit', labels: L('Submit'), from: ['DRAFT'], to: 'SUBMITTED', permissions: [], guard: null, evidence: { photo: false, gps: false, signature: false, comment: true, formKey: null }, sideEffects: [], approvalRuleKey: null },
      { key: 'activate', labels: L('Activate'), from: ['SUBMITTED'], to: 'ACTIVE', permissions: [], guard: null, evidence: { photo: false, gps: false, signature: false, comment: false, formKey: null }, sideEffects: [], approvalRuleKey: 'asset_value' },
    ],
    layout: {},
  };
  const w1 = workflowDefSchema.parse((await api.patch(`${S}/workflows/asset_flow`, { draft: body, version: wf.version })).data);
  const ent = entityDefSchema.parse(
    (await api.patch(`${S}/entities/asset`, { draft: { schema: ASSET_SCHEMA, uniqueKeys: [], searchFields: ['assetTag', 'name'], titleTemplate: '{assetTag} — {name}', relations: [], workflowKey: 'asset_flow', nodeTreeKey: null, ownerSemantics: 'CREATOR' }, version: e0.version })).data,
  );
  const rule = approvalRuleSchema.parse(
    (await api.post(`${S}/approval-rules`, { key: 'asset_value', labels: L('High-value asset'), reason: R, draft: { entityKey: 'asset', trigger: 'activate', condition: { '>': [{ var: 'amount' }, 50000] }, priority: 10, steps: [{ route: { type: 'LEVELS_UP', levels: 1 }, mode: 'ANY', slaHours: 24 }], reminderHours: [], escalation: 'NONE', allowDelegation: true, fallback: 'ORG_ADMIN', selfApproval: false } })).data,
  );
  // publish: workflow (needs the rule to exist), rule, entity — each with an impact preview first
  expect(publishPreviewSchema.parse((await api.get(`${S}/workflows/asset_flow/publish-preview`)).data).problems).toEqual([]);
  await api.post(`${S}/workflows/asset_flow/publish`, { version: w1.version, reason: R });
  await api.post(`${S}/approval-rules/asset_value/publish`, { version: rule.version, reason: R });
  const prev = publishPreviewSchema.parse((await api.get(`${S}/entities/asset/publish-preview`)).data);
  expect(prev.problems).toEqual([]);
  const pub = entityDefSchema.parse((await api.post(`${S}/entities/asset/publish`, { version: ent.version, reason: R })).data);
  expect(pub).toMatchObject({ status: 'ACTIVE', publishedVersion: 1 });
  const form = formDefSchema.parse((await api.post(`${S}/forms`, { key: 'asset_inspection', labels: L('Asset inspection'), purpose: 'entity', entityKey: 'asset', reason: R })).data);
  expect(form.key).toBe('asset_inspection');
}

beforeAll(() => {
  usePlatform.setState(seedPlatform('SAMPLE'));
  useSession.setState({ tenantId: 'ten_nova' });
  const ws = getWs('ten_nova');
  admin = ws.employees.find((e) => e.roleIds.includes('role_org_admin'))!.id;
  // a field employee whose reporting chain has a manager
  for (const e of ws.employees) {
    if (e.id === admin || e.status !== 'ACTIVE') continue;
    const up = mockReportingChain('ten_nova', e.id).find((c) => c.depth > 0 && c.people.some((p) => p.isPrimary && p.userId !== e.id));
    const m = up?.people.find((p) => p.isPrimary && p.userId !== admin);
    if (m) {
      fieldUser = e.id;
      manager = m.userId;
      break;
    }
  }
});
beforeEach(() => {
  mockStudioState().tenants = {};
});

describe('Asset exit scenario (mock)', () => {
  it('define → create → submit → approve (amount above the threshold)', async () => {
    expect(fieldUser && manager).toBeTruthy();
    await defineAsset();
    // generated permissions: the Org Admin holds entity.asset.*
    expect(mockAuthzOf('ten_nova', admin).permissions).toEqual(expect.arrayContaining(['entity.asset.view', 'entity.asset.create']));
    // the field user may create and move assets (a role edit in the RBAC screens)
    const ids = new Set(mockRolesOf('ten_nova', fieldUser).map((r) => r.id));
    for (const r of mockRbacState().tenants.ten_nova.roles.filter((x) => ids.has(x.id))) r.permissionKeys = [...new Set([...r.permissionKeys, 'entity.asset.view', 'entity.asset.create', 'entity.asset.update'])];
    caller = { tenantId: 'ten_nova', userId: fieldUser };
    const rt = entityRuntimeSchema.parse((await api.get('/entities/asset')).data);
    expect(rt.states.map((x) => x.key)).toEqual(['DRAFT', 'SUBMITTED', 'ACTIVE']);

    // validation: regex, required-if, unique
    const bad = await fail(api.post('/entities/asset/records', { data: { assetTag: 'bad', name: 'Laptop', category: 'VEHICLE', amount: 10 }, operationId: crypto.randomUUID() }));
    expect(bad).toMatchObject({ code: 'VALIDATION_FAILED' });
    const op = crypto.randomUUID();
    const rec = entityRecordSchema.parse((await api.post('/entities/asset/records', { data: { assetTag: 'IT-0001', name: 'Laptop', category: 'IT', registration: 'ignored', amount: 80000 }, operationId: op })).data);
    expect({ state: rec.state?.key, title: rec.title }).toEqual({ state: 'DRAFT', title: 'IT-0001 — Laptop' });
    expect(rec.data).not.toHaveProperty('registration');
    // idempotent replay
    expect(entityRecordSchema.parse((await api.post('/entities/asset/records', { data: { assetTag: 'IT-0001', name: 'Laptop', category: 'IT', amount: 80000 }, operationId: op })).data).id).toBe(rec.id);
    expect(await fail(api.post('/entities/asset/records', { data: { assetTag: 'IT-0001', name: 'Dup', amount: 1 }, operationId: crypto.randomUUID() }))).toMatchObject({ code: 'DUPLICATE', status: 409, details: [{ path: 'data.assetTag', code: 'UNIQUE' }] });

    // submit: comment evidence required
    expect(await fail(api.post(`/entities/asset/records/${rec.id}/transitions`, { transition: 'submit', operationId: crypto.randomUUID(), version: rec.version }))).toMatchObject({ code: 'EVIDENCE_REQUIRED' });
    const sub = transitionResultSchema.parse((await api.post(`/entities/asset/records/${rec.id}/transitions`, { transition: 'submit', comment: 'please', operationId: crypto.randomUUID(), version: rec.version })).data);
    expect(sub).toMatchObject({ outcome: 'MOVED', record: { state: { key: 'SUBMITTED' } } });

    // rule tester (the configurator's tool)
    caller = { tenantId: 'ten_nova', userId: admin };
    const tr = ruleTestResultSchema.parse((await api.post(`${S}/approval-rules/test`, { entityKey: 'asset', transition: 'activate', record: { amount: 80000 }, requesterUserId: fieldUser })).data);
    expect(tr.matched?.key).toBe('asset_value');
    expect(tr.steps[0].approvers.map((a) => a.userId)).toContain(manager);
    expect(ruleTestResultSchema.parse((await api.post(`${S}/approval-rules/test`, { entityKey: 'asset', transition: 'activate', record: { amount: 100 }, requesterUserId: fieldUser })).data).matched).toBeNull();

    caller = { tenantId: 'ten_nova', userId: fieldUser };
    // activate above the threshold → approval request (record does not move yet)
    const act = transitionResultSchema.parse((await api.post(`/entities/asset/records/${rec.id}/transitions`, { transition: 'activate', operationId: crypto.randomUUID(), version: sub.record.version })).data);
    expect(act.outcome).toBe('PENDING_APPROVAL');
    expect(act.record.state?.key).toBe('SUBMITTED');
    const reqId = act.approvalRequestId!;
    // the admin raised it: self approval is refused; the fallback / chain approver acts
    const detail = approvalRequestDetailSchema.parse((await api.get(`/approvals/requests/${reqId}`)).data);
    const approver = detail.steps[0].approvers[0].userId;
    expect(approver).toBe(manager);
    expect(await fail(api.post(`/approvals/requests/${reqId}/actions`, { action: 'APPROVE', operationId: crypto.randomUUID() }))).toMatchObject({ status: 403 });
    caller = { tenantId: 'ten_nova', userId: approver };
    const inbox = z.array(approvalRequestSchema).parse((await api.get('/approvals/inbox', { query: { tab: 'mine' } })).data);
    expect(inbox.map((r) => r.id)).toContain(reqId);
    approvalRequestDetailSchema.parse((await api.post(`/approvals/requests/${reqId}/actions`, { action: 'APPROVE', comment: 'ok', operationId: crypto.randomUUID() })).data);
    caller = { tenantId: 'ten_nova', userId: fieldUser };
    const after = recordDetailSchema.parse((await api.get(`/entities/asset/records/${rec.id}`)).data);
    expect(after.state?.key).toBe('ACTIVE');
    expect(after.pendingApprovalId).toBeNull();
  });

  it('a value under the threshold moves straight on; a stale version is refused', async () => {
    await defineAsset();
    const rec = entityRecordSchema.parse((await api.post('/entities/asset/records', { data: { assetTag: 'IT-0002', name: 'Mouse', amount: 900 }, operationId: crypto.randomUUID() })).data);
    const sub = transitionResultSchema.parse((await api.post(`/entities/asset/records/${rec.id}/transitions`, { transition: 'submit', comment: 'x', operationId: crypto.randomUUID(), version: rec.version })).data);
    expect(await fail(api.post(`/entities/asset/records/${rec.id}/transitions`, { transition: 'activate', operationId: crypto.randomUUID(), version: rec.version }))).toMatchObject({ code: 'CONFLICT' });
    const act = transitionResultSchema.parse((await api.post(`/entities/asset/records/${rec.id}/transitions`, { transition: 'activate', operationId: crypto.randomUUID(), version: sub.record.version })).data);
    expect([act.outcome, act.record.state?.key]).toEqual(['MOVED', 'ACTIVE']);
  });
});
