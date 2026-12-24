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
  approvalActionResultSchema,
  approvalInboxItemSchema,
  approvalRequestDetailSchema,
  bulkResultSchema,
  delegationSchema,
  ruleDetailSchema,
  customFieldsViewSchema,
  entityDetailSchema,
  entityRecordSchema,
  formDetailSchema,
  formSubmissionSchema,
  publishResultSchema,
  publishedEntitySchema,
  recordWorkflowViewSchema,
  ruleTestResultSchema,
  transitionResultSchema,
  workflowDetailSchema,
  workflowPublishResultSchema,
  workflowSummarySchema,
} from './schemas';
import type { FormSchema } from '@/features/forms/engine';
import { orgDayOf } from '@/lib/time';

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
let ruleDef: z.infer<typeof ruleDetailSchema>;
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

  const e0 = entityDetailSchema.parse((await api.post(`${S}/entities`, { key: 'asset', labels: L('Asset'), pluralLabels: L('Assets'), reason: R })).data);
  expect(e0.status).toBe('DRAFT');
  const definition = {
    states: [
      { code: 'DRAFT', labels: L('Draft'), color: '#64748b', category: 'OPEN', initial: true },
      { code: 'SUBMITTED', labels: L('Submitted'), color: '#2563eb', category: 'IN_PROGRESS' },
      { code: 'ACTIVE', labels: L('Active'), color: '#16a34a', category: 'DONE', terminal: true },
    ],
    transitions: [
      { from: 'DRAFT', to: 'SUBMITTED', action: 'submit', labels: L('Submit'), evidence: { comment: true } },
      { from: 'SUBMITTED', to: 'ACTIVE', action: 'activate', labels: L('Activate'), approvalRule: 'asset_value' },
    ],
  };
  // §11.6: the workflow's references are checked on save — the bound rule must exist
  expect(await fail(api.post(`${S}/workflows`, { key: 'asset_flow', labels: L('Asset flow'), definition, reason: R }))).toMatchObject({ code: 'VALIDATION_FAILED', details: [{ path: 'definition.transitions.1.approvalRule', code: 'RULE_NOT_FOUND' }] });
  // a rule names an existing entity
  expect(await fail(api.post(`${S}/approval-rules`, { key: 'asset_value', labels: L('High-value asset'), entityKey: 'nope', reason: R, definition: { steps: [{ route: { type: 'LEVELS_UP', levels: 1 } }] } }))).toMatchObject({ code: 'VALIDATION_FAILED', details: [{ path: 'entityKey', code: 'ENTITY_NOT_FOUND' }] });
  ruleDef = ruleDetailSchema.parse(
    (await api.post(`${S}/approval-rules`, { key: 'asset_value', labels: L('High-value asset'), entityKey: 'asset', reason: R, definition: { triggerActions: ['activate'], condition: { '>': [{ var: 'amount' }, 50000] }, priority: 10, steps: [{ route: { type: 'LEVELS_UP', levels: 1 }, mode: 'ANY', slaHours: 24 }] } })).data,
  );
  expect(ruleDef).toMatchObject({ status: 'DRAFT', publishedVersion: null, hasDraftChanges: true, draft: { treeKey: 'ORG_REPORTING', delegationAllowed: true, selfApproval: 'FORBIDDEN', steps: [{ escalation: 'NEXT_LEVEL', reminderHours: [] }] } });
  expect(await fail(api.post(`${S}/approval-rules/asset_value/activate`, { version: ruleDef.version, reason: R }))).toMatchObject({ code: 'CONFLICT', details: { reason: 'NOT_PUBLISHED' } });
  expect(await fail(api.patch(`${S}/approval-rules/asset_value`, { definition: { steps: [{ route: { type: 'LEVELS_UP', levels: 1 }, reminderHours: [4, 2] }] }, version: ruleDef.version, reason: R }))).toMatchObject({ details: [{ path: 'definition.steps.0.reminderHours', code: 'NOT_ASCENDING' }] });
  ruleDef = ruleDetailSchema.parse((await api.post(`${S}/approval-rules/asset_value/publish`, { version: ruleDef.version, reason: R })).data);
  expect(ruleDef).toMatchObject({ status: 'ACTIVE', publishedVersion: 1, hasDraftChanges: false, versions: [{ version: 1 }] });
  const wf = workflowDetailSchema.parse((await api.post(`${S}/workflows`, { key: 'asset_flow', labels: L('Asset flow'), definition, reason: R })).data);
  expect(wf).toMatchObject({ publishedVersion: null, hasDraftChanges: true, version: 1, stateCount: 3, published: null });
  const dryWf = workflowPublishResultSchema.parse((await api.post(`${S}/workflows/asset_flow/publish`, { version: wf.version, reason: R, dryRun: true })).data);
  expect(dryWf).toMatchObject({ dryRun: true, fromVersion: null, toVersion: 1, diff: { statesAdded: ['DRAFT', 'SUBMITTED', 'ACTIVE'], transitionsAdded: ['DRAFT/submit→SUBMITTED', 'SUBMITTED/activate→ACTIVE'] }, impact: { records: 0 } });
  await api.post(`${S}/workflows/asset_flow/publish`, { version: wf.version, reason: R });
  // the server's checks: unknown field in the search fields, a master list that does not exist
  expect(await fail(api.patch(`${S}/entities/asset`, { definition: { schema: ASSET_SCHEMA, searchFields: ['nope'] }, version: e0.version, reason: R }))).toMatchObject({ code: 'VALIDATION_FAILED', details: [{ path: 'definition.searchFields.0', code: 'UNKNOWN_FIELD' }] });
  expect(await fail(api.patch(`${S}/entities/asset`, { definition: { schema: { schemaVersion: 1, fields: [{ key: 'c', type: 'dropdown', options: 'master:nope' }] } }, version: e0.version, reason: R }))).toMatchObject({ details: [{ path: 'definition.schema.fields', code: 'MASTER_NOT_FOUND' }] });
  const ent = entityDetailSchema.parse(
    (await api.patch(`${S}/entities/asset`, { definition: { schema: ASSET_SCHEMA, searchFields: ['assetTag', 'name'], listColumns: ['category', 'amount'], titleTemplate: '{assetTag} — {name}', workflowKey: 'asset_flow' }, version: e0.version, reason: R })).data,
  );
  expect(ent).toMatchObject({ hasDraftChanges: true, draft: { ownerMode: 'CREATOR', relations: [] } });
  const prev = publishResultSchema.parse((await api.post(`${S}/entities/asset/publish`, { version: ent.version, reason: R, dryRun: true })).data);
  expect(prev).toMatchObject({ dryRun: true, fromVersion: null, toVersion: 1, breaking: [], impact: { records: 0 } });
  expect(prev.diff.added).toEqual(['assetTag', 'name', 'category', 'registration', 'amount']);
  const pub = (await api.post(`${S}/entities/asset/publish`, { version: ent.version, reason: R })).data;
  publishResultSchema.parse(pub);
  expect(pub).toMatchObject({ dryRun: false, toVersion: 1, entity: { status: 'ACTIVE', publishedVersion: 1, hasDraftChanges: false } });
  const form = formDetailSchema.parse((await api.post(`${S}/forms`, { key: 'asset_inspection', labels: L('Asset inspection'), purpose: 'entity', entityKey: 'asset', schema: { schemaVersion: 1, fields: [{ key: 'ok', type: 'checkbox', required: true }] }, reason: R })).data);
  expect(form).toMatchObject({ key: 'asset_inspection', status: 'DRAFT', hasDraftChanges: true });
  await api.post(`${S}/forms/asset_inspection/publish`, { version: form.version, reason: R });
}

/** A role edit: adds keys to every role of the user (the role editor in the RBAC screens). */
function grant(userId: string, keys: string[]) {
  const ids = new Set(mockRolesOf('ten_nova', userId).map((r) => r.id));
  for (const r of mockRbacState().tenants.ten_nova.roles.filter((x) => ids.has(x.id))) r.permissionKeys = [...new Set([...r.permissionKeys, ...keys])];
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
    // generated permissions are granted to no role automatically (Org Admin included)
    expect(mockAuthzOf('ten_nova', admin).permissions).not.toContain('entity.asset.view');
    caller = { tenantId: 'ten_nova', userId: admin };
    expect(await fail(api.get('/entities/asset/records'))).toMatchObject({ status: 403 });
    // the role editor grants them: the admin and the field user may create and move assets
    grant(admin, ['entity.asset.view', 'entity.asset.create', 'entity.asset.update']);
    grant(fieldUser, ['entity.asset.view', 'entity.asset.create', 'entity.asset.update']);
    caller = { tenantId: 'ten_nova', userId: fieldUser };
    const rt = publishedEntitySchema.parse((await api.get('/entities/asset')).data);
    expect(rt.can).toMatchObject({ view: true, create: true, update: true, delete: false });
    expect(rt.definition.workflowKey).toBe('asset_flow');

    // validation: regex, required-if (engine codes, bare field paths), unknown body keys
    const bad = await fail(api.post('/entities/asset/records', { data: { assetTag: 'bad', name: 'Laptop', category: 'VEHICLE', amount: 10 } }));
    expect(bad).toMatchObject({ code: 'VALIDATION_FAILED', status: 400 });
    expect((bad.details as { path: string; code: string }[]).map((d) => `${d.path}:${d.code}`).sort()).toEqual(['assetTag:PATTERN', 'registration:REQUIRED']);
    expect(await fail(api.post('/entities/asset/records', { data: {}, operationId: 'x' }))).toMatchObject({ code: 'VALIDATION_FAILED', details: [{ path: 'operationId' }] });
    const op = crypto.randomUUID();
    const rec = entityRecordSchema.parse((await api.post('/entities/asset/records', { data: { assetTag: 'IT-0001', name: 'Laptop', category: 'IT', registration: 'ignored', amount: 80000 } }, { idempotencyKey: op })).data);
    expect({ state: rec.stateKey, title: rec.title, owner: rec.ownerUserId, wf: rec.workflowKey }).toEqual({ state: 'DRAFT', title: 'IT-0001 — Laptop', owner: fieldUser, wf: 'asset_flow' });
    expect(rec.data).not.toHaveProperty('registration');
    // Idempotency-Key replay of the same request → the first record; the same key for another body → 409 (as the server, b2e4d64)
    expect(entityRecordSchema.parse((await api.post('/entities/asset/records', { data: { assetTag: 'IT-0001', name: 'Laptop', category: 'IT', registration: 'ignored', amount: 80000 } }, { idempotencyKey: op })).data).id).toBe(rec.id);
    expect(await fail(api.post('/entities/asset/records', { data: { assetTag: 'IT-0001', name: 'Laptop', category: 'IT', amount: 80000 } }, { idempotencyKey: op }))).toMatchObject({ code: 'CONFLICT' });
    // unique (case-insensitive): 400 UNIQUE on the field
    expect(await fail(api.post('/entities/asset/records', { data: { assetTag: 'IT-0001', name: 'Dup', amount: 1 } }))).toMatchObject({ code: 'VALIDATION_FAILED', status: 400, details: [{ path: 'assetTag', code: 'UNIQUE' }] });
    // full-text search over title + search fields; f. only on search fields
    const found = z.array(entityRecordSchema).parse((await api.get('/entities/asset/records', { query: { search: 'laptop it-0001' } })).data);
    expect(found.map((r) => r.id)).toEqual([rec.id]);
    expect(await fail(api.get('/entities/asset/records', { query: { 'f.amount': '1' } }))).toMatchObject({ code: 'VALIDATION_FAILED', details: [{ path: 'f.amount' }] });
    // an entity form submission about the record (form.submission.create is granted in the role editor)
    caller = { tenantId: 'ten_nova', userId: admin };
    const opS = crypto.randomUUID();
    expect(await fail(api.post('/forms/asset_inspection/submissions', { operationId: opS, values: { ok: true } }))).toMatchObject({ details: [{ path: 'recordId', code: 'REQUIRED' }] });
    const s1 = formSubmissionSchema.parse((await api.post('/forms/asset_inspection/submissions', { operationId: opS, values: { ok: true }, recordId: rec.id })).data);
    // the same operationId with the same content → the first submission; with other content → 409 OPERATION_ID_REUSED
    // (beatplan_back bef66f6: a corrected form is never told that it is saved)
    expect(formSubmissionSchema.parse((await api.post('/forms/asset_inspection/submissions', { operationId: opS, values: { ok: true }, recordId: rec.id })).data).id).toBe(s1.id);
    expect(await fail(api.post('/forms/asset_inspection/submissions', { operationId: opS, values: { ok: false }, recordId: rec.id }))).toMatchObject({ code: 'CONFLICT', status: 409, details: { reason: 'OPERATION_ID_REUSED' } });
    caller = { tenantId: 'ten_nova', userId: fieldUser };

    // the record's workflow: state, what the caller may run now, history
    const v0 = recordWorkflowViewSchema.parse((await api.get(`/entities/asset/records/${rec.id}/workflow`)).data);
    expect(v0).toMatchObject({ workflowKey: 'asset_flow', workflowVersion: 1, state: { code: 'DRAFT', category: 'OPEN' }, available: [{ action: 'submit', to: 'SUBMITTED', evidence: { comment: true }, needsApproval: false }], history: [] });
    // the wrong action, then missing evidence (422 with what is missing)
    expect(await fail(api.post(`/entities/asset/records/${rec.id}/transitions`, { transition: 'activate', operationId: crypto.randomUUID(), version: rec.version }))).toMatchObject({ code: 'INVALID_TRANSITION', status: 409, details: { reason: 'NOT_FROM_STATE', state: 'DRAFT', available: ['submit'] } });
    expect(await fail(api.post(`/entities/asset/records/${rec.id}/transitions`, { transition: 'submit', operationId: crypto.randomUUID(), version: rec.version }))).toMatchObject({ code: 'EVIDENCE_REQUIRED', status: 422, details: { missing: ['comment'], form: null } });
    const opT = crypto.randomUUID();
    const sub = transitionResultSchema.parse((await api.post(`/entities/asset/records/${rec.id}/transitions`, { transition: 'submit', comment: 'please', operationId: opT, version: rec.version })).data);
    expect(sub).toMatchObject({ outcome: 'APPLIED', replayed: false, log: { action: 'submit', fromState: 'DRAFT', toState: 'SUBMITTED', outcome: 'APPLIED', comment: 'please' }, record: { stateKey: 'SUBMITTED' } });
    // same operationId → the first result; by another user → 409
    expect(transitionResultSchema.parse((await api.post(`/entities/asset/records/${rec.id}/transitions`, { transition: 'submit', comment: 'please', operationId: opT, version: rec.version })).data)).toMatchObject({ replayed: true, log: { id: sub.log.id } });
    caller = { tenantId: 'ten_nova', userId: admin };
    expect(await fail(api.post(`/entities/asset/records/${rec.id}/transitions`, { transition: 'submit', operationId: opT, version: rec.version }))).toMatchObject({ code: 'CONFLICT', details: { reason: 'OPERATION_ID_REUSED' } });
    caller = { tenantId: 'ten_nova', userId: fieldUser };
    expect(recordWorkflowViewSchema.parse((await api.get(`/entities/asset/records/${rec.id}/workflow`)).data).available).toEqual([expect.objectContaining({ action: 'activate', needsApproval: true })]);

    // rule tester (the configurator's tool)
    caller = { tenantId: 'ten_nova', userId: admin };
    const tr = ruleTestResultSchema.parse((await api.post(`${S}/approval-rules/test`, { entityKey: 'asset', transition: 'activate', record: { amount: 80000 }, requesterUserId: fieldUser })).data);
    expect(tr.matched).toEqual({ ruleKey: 'asset_value', version: 1, priority: 10 });
    expect(tr.candidates).toEqual([{ ruleKey: 'asset_value', matched: true, reason: 'MATCHED' }]);
    expect(tr.requester.id).toBe(fieldUser);
    expect(tr.steps[0].approvers).toContainEqual(expect.objectContaining({ userId: manager, via: 'ROUTE', reason: expect.objectContaining({ code: 'LEVELS_UP' }) }));
    // the rule's draft can be tested before publishing; a condition that does not hold
    expect(ruleTestResultSchema.parse((await api.post(`${S}/approval-rules/test`, { entityKey: 'asset', transition: 'activate', record: { amount: 80000 }, requesterUserId: fieldUser, ruleKey: 'asset_value' })).data).matched).toEqual({ ruleKey: 'asset_value', version: null, priority: 10 });
    expect(ruleTestResultSchema.parse((await api.post(`${S}/approval-rules/test`, { entityKey: 'asset', transition: 'activate', record: { amount: 100 }, requesterUserId: fieldUser })).data)).toMatchObject({ matched: null, candidates: [{ ruleKey: 'asset_value', matched: false, reason: 'CONDITION_FALSE' }] });

    caller = { tenantId: 'ten_nova', userId: fieldUser };
    // activate above the threshold → approval request (record does not move yet)
    const act = transitionResultSchema.parse((await api.post(`/entities/asset/records/${rec.id}/transitions`, { transition: 'activate', operationId: crypto.randomUUID(), version: sub.record.version })).data);
    expect(act.outcome).toBe('PENDING_APPROVAL');
    expect(act.record).toMatchObject({ stateKey: 'SUBMITTED', pendingApprovalRequestId: act.log.approvalRequestId });
    expect(recordWorkflowViewSchema.parse((await api.get(`/entities/asset/records/${rec.id}/workflow`)).data)).toMatchObject({ available: [], pendingApprovalRequestId: act.log.approvalRequestId });
    // editing waits for the approval
    expect(await fail(api.patch(`/entities/asset/records/${rec.id}`, { data: { name: 'x' }, version: act.record.version }))).toMatchObject({ code: 'CONFLICT', details: { reason: 'PENDING_APPROVAL' } });
    const reqId = act.log.approvalRequestId!;
    const detail = approvalRequestDetailSchema.parse((await api.get(`/approvals/requests/${reqId}`)).data);
    expect(detail).toMatchObject({ status: 'PENDING', version: 1, action: 'activate', fromState: 'SUBMITTED', toState: 'ACTIVE', requester: { id: fieldUser }, record: { id: rec.id, formKey: 'asset', formVersion: 1 }, can: { approve: false, cancel: true }, history: [{ action: 'SUBMIT' }] });
    expect(detail.form.schema?.fields.map((f) => f.key)).toContain('amount');
    expect(detail.steps[0].approvers.map((a) => a.userId)).toContain(manager);
    // the requester may not decide their own request
    expect(await fail(api.post(`/approvals/requests/${reqId}/actions`, { action: 'APPROVE', operationId: crypto.randomUUID(), version: 1 }))).toMatchObject({ status: 403, code: 'FORBIDDEN', details: { reason: 'SELF_APPROVAL_FORBIDDEN' } });
    // my requests (any signed-in user)
    expect(z.array(approvalInboxItemSchema).parse((await api.get('/approvals/inbox', { query: { box: 'requested' } })).data).map((r) => r.id)).toEqual([reqId]);
    caller = { tenantId: 'ten_nova', userId: manager };
    const inbox = z.array(approvalInboxItemSchema).parse((await api.get('/approvals/inbox', { query: { box: 'mine' } })).data);
    expect(inbox.find((r) => r.id === reqId)).toMatchObject({ mine: { via: 'ROUTE', delegatedFrom: null }, step: { index: 0, count: 1, mode: 'ANY', overdue: false } });
    // reject / return need a comment; a stale version is refused
    expect(await fail(api.post(`/approvals/requests/${reqId}/actions`, { action: 'REJECT', operationId: crypto.randomUUID(), version: 1 }))).toMatchObject({ code: 'VALIDATION_FAILED', details: [{ path: 'comment', code: 'REQUIRED' }] });
    expect(await fail(api.post(`/approvals/requests/${reqId}/actions`, { action: 'APPROVE', operationId: crypto.randomUUID(), version: 2 }))).toMatchObject({ code: 'CONFLICT', details: { reason: 'REQUEST_CHANGED', currentVersion: 1 } });
    // a comment does not change the version
    approvalActionResultSchema.parse((await api.post(`/approvals/requests/${reqId}/actions`, { action: 'COMMENT', comment: 'checking the invoice', operationId: crypto.randomUUID(), version: 1 })).data);
    const opA = crypto.randomUUID();
    const res = approvalActionResultSchema.parse((await api.post(`/approvals/requests/${reqId}/actions`, { action: 'APPROVE', comment: 'ok', operationId: opA, version: 1 })).data);
    expect(res).toMatchObject({ status: 'APPROVED', replayed: false, version: 2 });
    expect(approvalActionResultSchema.parse((await api.post(`/approvals/requests/${reqId}/actions`, { action: 'APPROVE', comment: 'ok', operationId: opA, version: 1 })).data)).toMatchObject({ replayed: true, status: 'APPROVED' });
    // the same operationId with another comment is refused, never answered with the first result (bef66f6)
    expect(await fail(api.post(`/approvals/requests/${reqId}/actions`, { action: 'APPROVE', comment: 'ok, see X', operationId: opA, version: 1 }))).toMatchObject({ code: 'CONFLICT', details: { reason: 'OPERATION_ID_REUSED' } });
    expect(await fail(api.post(`/approvals/requests/${reqId}/actions`, { action: 'APPROVE', operationId: crypto.randomUUID(), version: 2 }))).toMatchObject({ code: 'CONFLICT', details: { reason: 'ALREADY_DECIDED', status: 'APPROVED' } });
    expect(z.array(approvalInboxItemSchema).parse((await api.get('/approvals/inbox', { query: { box: 'decided' } })).data).map((r) => r.id)).toContain(reqId);
    const h = approvalRequestDetailSchema.parse((await api.get(`/approvals/requests/${reqId}`)).data).history.map((x) => x.action);
    expect(h).toEqual(['APPROVE', 'COMMENT', 'SUBMIT']);
    caller = { tenantId: 'ten_nova', userId: fieldUser };
    const after = entityRecordSchema.parse((await api.get(`/entities/asset/records/${rec.id}`)).data);
    expect(after).toMatchObject({ stateKey: 'ACTIVE', pendingApprovalRequestId: null });
    const hist = recordWorkflowViewSchema.parse((await api.get(`/entities/asset/records/${rec.id}/workflow`)).data).history;
    expect(hist.map((h) => `${h.action}:${h.outcome}:${h.toState}`)).toEqual(['activate:APPROVED:ACTIVE', 'activate:PENDING_APPROVAL:ACTIVE', 'submit:APPLIED:SUBMITTED']);

    // a breaking change needs acceptBreaking once records exist
    caller = { tenantId: 'ten_nova', userId: admin };
    const d = entityDetailSchema.parse((await api.get(`${S}/entities/asset`)).data);
    const fields = [...ASSET_SCHEMA.fields.filter((f) => f.key !== 'registration'), { key: 'serial', type: 'text' as const, required: true }];
    const d2 = entityDetailSchema.parse((await api.patch(`${S}/entities/asset`, { definition: { ...d.draft, schema: { schemaVersion: 1, fields } }, version: d.version, reason: R })).data);
    const dry = publishResultSchema.parse((await api.post(`${S}/entities/asset/publish`, { version: d2.version, reason: R, dryRun: true })).data);
    expect(dry.breaking).toEqual([{ key: 'registration', reason: 'REMOVED' }, { key: 'serial', reason: 'NEW_REQUIRED' }]);
    expect(await fail(api.post(`${S}/entities/asset/publish`, { version: d2.version, reason: R }))).toMatchObject({ code: 'CONFLICT', details: { reason: 'BREAKING_CHANGES' } });
    expect(publishResultSchema.parse((await api.post(`${S}/entities/asset/publish`, { version: d2.version, reason: R, acceptBreaking: true })).data).toVersion).toBe(2);
    // records keep version 1 until edited
    expect(entityRecordSchema.parse((await api.get(`/entities/asset/records/${rec.id}`)).data).entityVersion).toBe(1);
  });

  it('§11.8 review fixes: snapshot / hidden record data, approved fields locked, edit policy, read-only, strict side effects, evidence ids, fallback settings, rule warnings', async () => {
    await defineAsset();
    grant(admin, ['entity.asset.view', 'entity.asset.create', 'entity.asset.update']);
    grant(fieldUser, ['entity.asset.view', 'entity.asset.create', 'entity.asset.update']);
    caller = { tenantId: 'ten_nova', userId: fieldUser };
    const rec = entityRecordSchema.parse((await api.post('/entities/asset/records', { data: { assetTag: 'IT-0101', name: 'Laptop', category: 'IT', amount: 80000 } })).data);
    expect(rec.lockedFields).toEqual([]);
    // evidence: free text is refused (file ids + GPS with accuracy and capturedAt)
    expect(await fail(api.post(`/entities/asset/records/${rec.id}/transitions`, { transition: 'submit', comment: 'x', operationId: crypto.randomUUID(), version: rec.version, evidence: { photos: ['upload:1/a.jpg'] } }))).toMatchObject({ code: 'VALIDATION_FAILED', details: [{ path: 'evidence.photos' }] });
    expect(await fail(api.post(`/entities/asset/records/${rec.id}/transitions`, { transition: 'submit', comment: 'x', operationId: crypto.randomUUID(), version: rec.version, evidence: { gps: { lat: 1, lng: 2 } } }))).toMatchObject({ details: [{ path: 'evidence.gps.accuracy' }] });
    const sub = transitionResultSchema.parse((await api.post(`/entities/asset/records/${rec.id}/transitions`, { transition: 'submit', comment: 'x', operationId: crypto.randomUUID(), version: rec.version, evidence: { gps: { lat: 18.5, lng: 73.8, accuracy: 12, capturedAt: '2026-12-16T10:00:00+05:30' } } })).data);
    const act = transitionResultSchema.parse((await api.post(`/entities/asset/records/${rec.id}/transitions`, { transition: 'activate', operationId: crypto.randomUUID(), version: sub.record.version })).data);
    const reqId = act.log.approvalRequestId!;
    // the requester sees LIVE data while pending; a rule manager who is not a participant sees none
    expect(approvalRequestDetailSchema.parse((await api.get(`/approvals/requests/${reqId}`)).data).record.dataSource).toBe('LIVE');
    caller = { tenantId: 'ten_nova', userId: admin };
    const hidden = approvalRequestDetailSchema.parse((await api.get(`/approvals/requests/${reqId}`)).data);
    expect(hidden.record).toMatchObject({ dataSource: 'HIDDEN', data: {} });
    caller = { tenantId: 'ten_nova', userId: manager };
    await api.post(`/approvals/requests/${reqId}/actions`, { action: 'APPROVE', operationId: crypto.randomUUID(), version: 1 });
    // decided: the approver sees the record as submitted
    expect(approvalRequestDetailSchema.parse((await api.get(`/approvals/requests/${reqId}`)).data).record).toMatchObject({ dataSource: 'SNAPSHOT', data: { amount: 80000 } });
    caller = { tenantId: 'ten_nova', userId: fieldUser };
    const after = entityRecordSchema.parse((await api.get(`/entities/asset/records/${rec.id}`)).data);
    // the rule read `amount`: approved values stay approved; ACTIVE is DONE → the record is locked by the edit policy
    expect(after).toMatchObject({ stateKey: 'ACTIVE', lockedFields: ['amount'] });
    expect(await fail(api.patch(`/entities/asset/records/${rec.id}`, { data: { name: 'x' }, version: after.version }))).toMatchObject({ code: 'CONFLICT', status: 409, details: { reason: 'RECORD_LOCKED', state: 'ACTIVE', category: 'DONE' } });

    caller = { tenantId: 'ten_nova', userId: admin };
    // read-only fields: a client-set value is a 400 READ_ONLY, never silently dropped
    const d = entityDetailSchema.parse((await api.get(`${S}/entities/asset`)).data);
    const ro = { schemaVersion: 1, fields: [...ASSET_SCHEMA.fields, { key: 'note', type: 'text' as const, readOnly: true, default: 'fixed' }] };
    const d2 = entityDetailSchema.parse((await api.patch(`${S}/entities/asset`, { definition: { ...d.draft, schema: ro }, version: d.version, reason: R })).data);
    const dry = publishResultSchema.parse((await api.post(`${S}/entities/asset/publish`, { version: d2.version, reason: R, dryRun: true })).data);
    expect(dry.impact).toMatchObject({ records: 1, byVersion: [{ version: 1, records: 1 }], duplicates: [] });
    await api.post(`${S}/entities/asset/publish`, { version: d2.version, reason: R });
    expect(await fail(api.post('/entities/asset/records', { data: { assetTag: 'IT-0102', name: 'B', amount: 1, note: 'mine' } }))).toMatchObject({ code: 'VALIDATION_FAILED', details: [{ path: 'note', code: 'READ_ONLY' }] });

    // side effects are strict per type; webhooks wait for the Phase 12 endpoint registry
    const wf = workflowDetailSchema.parse((await api.get(`${S}/workflows/asset_flow`)).data);
    const def = structuredClone(wf.published!);
    def.transitions[0].sideEffects = [{ type: 'notify', config: { to: 'OWNER', template: 'workflow.state_changed' } }];
    workflowDetailSchema.parse((await api.patch(`${S}/workflows/asset_flow`, { definition: def, version: wf.version, reason: R })).data);
    def.transitions[0].sideEffects = [{ type: 'notify', config: { to: 'u-1', template: 'x.y' } }];
    expect(await fail(api.patch(`${S}/workflows/asset_flow`, { definition: def, version: wf.version + 1, reason: R }))).toMatchObject({ details: [{ path: 'definition.transitions.0.sideEffects.0.config.to' }] });
    def.transitions[0].sideEffects = [{ type: 'webhook', config: { endpointId: crypto.randomUUID() } }];
    expect(await fail(api.patch(`${S}/workflows/asset_flow`, { definition: def, version: wf.version + 1, reason: R }))).toMatchObject({ details: [{ path: 'definition.transitions.0.sideEffects.0', code: 'WEBHOOK_NOT_AVAILABLE', params: { untilPhase: 12 } }] });

    // fallback approvers are tenant data
    expect((await api.get('/approvals/settings')).data).toEqual({ fallbackRoleKeys: ['ORG_ADMIN'], version: 0, updatedAt: null });
    expect(await fail(api.put('/approvals/settings', { fallbackRoleKeys: ['NOPE'], version: 0, reason: R }))).toMatchObject({ details: [{ path: 'fallbackRoleKeys.0', code: 'ROLE_NOT_FOUND' }] });
    expect((await api.put('/approvals/settings', { fallbackRoleKeys: ['ORG_ADMIN'], version: 0, reason: R })).data).toMatchObject({ version: 1 });
    expect(await fail(api.put('/approvals/settings', { fallbackRoleKeys: ['ORG_ADMIN'], version: 0, reason: R }))).toMatchObject({ code: 'CONFLICT', details: { reason: 'VERSION_CONFLICT' } });

    // rule warnings: a trigger the workflow does not have (non-blocking)
    const rd = ruleDetailSchema.parse((await api.get(`${S}/approval-rules/asset_value`)).data);
    const w = ruleDetailSchema.parse((await api.patch(`${S}/approval-rules/asset_value`, { definition: { ...rd.draft, triggerActions: ['activate', 'archive'] }, version: rd.version, reason: R })).data);
    expect(w.warnings).toEqual([{ path: 'definition.triggerActions.1', code: 'UNKNOWN_ACTION', params: { action: 'archive' } }]);
  });

  it('approvals: ALL step, bulk with per-item results, next step, return, cancel, delegations', async () => {
    await defineAsset();
    grant(fieldUser, ['entity.asset.view', 'entity.asset.create', 'entity.asset.update']);
    // bulk decisions and delegations are role permissions (the role editor grants them)
    grant(manager, ['approval.inbox.view', 'approval.request.act', 'approval.request.bulk_act', 'approval.delegation.manage']);
    grant(admin, ['approval.request.bulk_act']);
    caller = { tenantId: 'ten_nova', userId: admin };
    // two steps: the manager AND the admin, then one level up (no escalation)
    const d2 = ruleDetailSchema.parse((await api.patch(`${S}/approval-rules/asset_value`, { definition: { ...ruleDef.draft, steps: [{ route: { type: 'USERS', userIds: [manager, admin] }, mode: 'ALL' }, { route: { type: 'LEVELS_UP', levels: 1 }, escalation: 'NONE' }] }, version: ruleDef.version, reason: R })).data);
    expect(d2).toMatchObject({ hasDraftChanges: true, publishedVersion: 1 });
    await api.post(`${S}/approval-rules/asset_value/publish`, { version: d2.version, reason: R });
    caller = { tenantId: 'ten_nova', userId: fieldUser };
    const ids: string[] = [];
    for (const tag of ['IT-0101', 'IT-0102']) {
      const rec = entityRecordSchema.parse((await api.post('/entities/asset/records', { data: { assetTag: tag, name: 'Server', amount: 90000 } })).data);
      const sub = transitionResultSchema.parse((await api.post(`/entities/asset/records/${rec.id}/transitions`, { transition: 'submit', comment: 'x', operationId: crypto.randomUUID(), version: rec.version })).data);
      const act = transitionResultSchema.parse((await api.post(`/entities/asset/records/${rec.id}/transitions`, { transition: 'activate', operationId: crypto.randomUUID(), version: sub.record.version })).data);
      expect(act.outcome).toBe('PENDING_APPROVAL');
      ids.push(act.log.approvalRequestId!);
    }
    const [a, b] = ids;
    // the manager approves both in bulk: an ALL step waits for the admin (version unchanged)
    caller = { tenantId: 'ten_nova', userId: manager };
    const bulk1 = bulkResultSchema.parse((await api.post('/approvals/bulk', { action: 'APPROVE', items: ids.map((requestId) => ({ requestId, version: 1, operationId: crypto.randomUUID() })) })).data);
    expect(bulk1.results).toEqual([{ requestId: a, ok: true, status: 'PENDING', error: null }, { requestId: b, ok: true, status: 'PENDING', error: null }]);
    expect(await fail(api.post('/approvals/bulk', { action: 'REJECT', items: [{ requestId: a, version: 1, operationId: crypto.randomUUID() }] }))).toMatchObject({ details: [{ path: 'comment', code: 'REQUIRED' }] });
    // the admin: one stale item fails alone (never all-or-nothing)
    caller = { tenantId: 'ten_nova', userId: admin };
    const bulk2 = bulkResultSchema.parse((await api.post('/approvals/bulk', { action: 'APPROVE', items: [{ requestId: a, version: 1, operationId: crypto.randomUUID() }, { requestId: b, version: 7, operationId: crypto.randomUUID() }] })).data);
    expect(bulk2.results).toEqual([
      { requestId: a, ok: true, status: 'PENDING', error: null },
      { requestId: b, ok: false, status: null, error: expect.objectContaining({ code: 'CONFLICT', reason: 'REQUEST_CHANGED' }) },
    ]);
    const da = approvalRequestDetailSchema.parse((await api.get(`/approvals/requests/${a}`)).data);
    expect(da).toMatchObject({ version: 2, step: { index: 1, count: 2 }, steps: [{ status: 'APPROVED' }, { status: 'PENDING' }] });
    expect(da.steps[1].approvers.map((x) => x.userId)).toContain(manager);
    // step 2: the manager returns it — the record stays and can be edited again
    caller = { tenantId: 'ten_nova', userId: manager };
    expect(approvalActionResultSchema.parse((await api.post(`/approvals/requests/${a}/actions`, { action: 'RETURN', comment: 'add the invoice', operationId: crypto.randomUUID(), version: 2 })).data)).toMatchObject({ status: 'RETURNED', version: 3 });
    caller = { tenantId: 'ten_nova', userId: fieldUser };
    const ra = approvalRequestDetailSchema.parse((await api.get(`/approvals/requests/${a}`)).data).record;
    expect(ra).toMatchObject({ stateKey: 'SUBMITTED' });
    expect(entityRecordSchema.parse((await api.get(`/entities/asset/records/${ra.id}`)).data).pendingApprovalRequestId).toBeNull();
    expect(recordWorkflowViewSchema.parse((await api.get(`/entities/asset/records/${ra.id}/workflow`)).data).history[0]).toMatchObject({ outcome: 'RETURNED', toState: 'SUBMITTED' });
    // the requester cancels the other one; only the requester may
    caller = { tenantId: 'ten_nova', userId: manager };
    expect(await fail(api.post(`/approvals/requests/${b}/actions`, { action: 'CANCEL', operationId: crypto.randomUUID(), version: 1 }))).toMatchObject({ code: 'FORBIDDEN', details: { reason: 'NOT_REQUESTER' } });
    caller = { tenantId: 'ten_nova', userId: fieldUser };
    expect(approvalActionResultSchema.parse((await api.post(`/approvals/requests/${b}/actions`, { action: 'CANCEL', operationId: crypto.randomUUID(), version: 1 })).data)).toMatchObject({ status: 'CANCELLED' });

    // delegations
    caller = { tenantId: 'ten_nova', userId: manager };
    const today = orgDayOf(); // the organization's day, like the mock (not the UTC date)
    expect(await fail(api.post('/approvals/delegations', { toUserId: manager, startsOn: today, endsOn: today, reason: R }))).toMatchObject({ details: [{ path: 'toUserId', code: 'SELF' }] });
    expect(await fail(api.post('/approvals/delegations', { toUserId: admin, startsOn: '2199-01-02', endsOn: '2199-01-01', reason: R }))).toMatchObject({ details: [{ path: 'endsOn', code: 'BEFORE_START' }] });
    const dl = delegationSchema.parse((await api.post('/approvals/delegations', { toUserId: admin, startsOn: today, endsOn: '2199-12-31', entityKeys: ['asset'], reason: R })).data);
    expect(dl).toMatchObject({ from: { id: manager }, to: { id: admin }, status: 'ACTIVE', entityKeys: ['asset'] });
    expect(await fail(api.post('/approvals/delegations', { toUserId: admin, startsOn: today, endsOn: today, reason: R }))).toMatchObject({ code: 'CONFLICT', details: { reason: 'OVERLAP', delegationId: dl.id } });
    expect(z.array(delegationSchema).parse((await api.get('/approvals/delegations')).data).map((x) => x.id)).toEqual([dl.id]);
    expect(await fail(api.get('/approvals/delegations', { query: { who: 'all' } }))).toMatchObject({ status: 403 });
    expect(delegationSchema.parse((await api.post(`/approvals/delegations/${dl.id}/revoke`, { reason: R })).data).status).toBe('REVOKED');
    expect(await fail(api.post(`/approvals/delegations/${dl.id}/revoke`, { reason: R }))).toMatchObject({ code: 'CONFLICT', details: { reason: 'NO_CHANGE' } });
  });

  it('a value under the threshold moves straight on; a stale version is refused', async () => {
    await defineAsset();
    grant(admin, ['entity.asset.view', 'entity.asset.create', 'entity.asset.update']);
    const rec = entityRecordSchema.parse((await api.post('/entities/asset/records', { data: { assetTag: 'IT-0002', name: 'Mouse', amount: 900 } })).data);
    const sub = transitionResultSchema.parse((await api.post(`/entities/asset/records/${rec.id}/transitions`, { transition: 'submit', comment: 'x', operationId: crypto.randomUUID(), version: rec.version })).data);
    expect(await fail(api.post(`/entities/asset/records/${rec.id}/transitions`, { transition: 'activate', operationId: crypto.randomUUID(), version: rec.version }))).toMatchObject({ code: 'CONFLICT' });
    const act = transitionResultSchema.parse((await api.post(`/entities/asset/records/${rec.id}/transitions`, { transition: 'activate', operationId: crypto.randomUUID(), version: sub.record.version })).data);
    expect([act.outcome, act.record.stateKey]).toEqual(['APPLIED', 'ACTIVE']);
  });

  it('workflow studio: draft versions, publish checks, impact per version + state, deactivated entity keys', async () => {
    await defineAsset();
    grant(admin, ['entity.asset.view', 'entity.asset.create', 'entity.asset.update']);
    await api.post('/entities/asset/records', { data: { assetTag: 'IT-0003', name: 'Desk', amount: 10 } });
    const list = z.array(workflowSummarySchema).parse((await api.get(`${S}/workflows`)).data);
    expect(list.find((w) => w.key === 'asset_flow')).toMatchObject({ publishedVersion: 1, hasDraftChanges: false, version: 2, usedBy: ['asset'] });
    // seeded F.3.3 workflows (published, no draft)
    expect(list.find((w) => w.key === 'beat_plan')).toMatchObject({ publishedVersion: 1, version: 0, hasDraftChanges: false });
    expect(await fail(api.post(`${S}/workflows/beat_plan/publish`, { version: 1, reason: R }))).toMatchObject({ code: 'CONFLICT', details: { reason: 'NO_DRAFT' } });
    const d = workflowDetailSchema.parse((await api.get(`${S}/workflows/asset_flow`)).data);
    const unreachable = { ...d.draft!, states: [...d.draft!.states, { code: 'LOST', labels: L('Lost'), category: 'CANCELLED' }] };
    expect(await fail(api.patch(`${S}/workflows/asset_flow`, { definition: unreachable, version: d.version, reason: R }))).toMatchObject({ details: [{ path: 'definition.states.3.code', code: 'UNREACHABLE_STATE' }] });
    const dup = { ...d.draft!, transitions: [...d.draft!.transitions, { from: 'DRAFT', to: 'ACTIVE', action: 'submit' }, { from: 'ACTIVE', to: 'DRAFT', action: 'reopen' }] };
    expect(((await fail(api.patch(`${S}/workflows/asset_flow`, { definition: dup, version: d.version, reason: R }))).details as { code: string }[]).map((x) => x.code)).toEqual(['DUPLICATE_TRANSITION', 'TERMINAL_HAS_TRANSITIONS']);
    expect(await fail(api.patch(`${S}/workflows/asset_flow`, { definition: { states: [{ code: 'bad', labels: L('x'), category: 'OPEN' }], transitions: [] }, version: d.version, reason: R }))).toMatchObject({ details: [{ path: 'definition.states.0.code' }] });
    expect(await fail(api.patch(`${S}/workflows/asset_flow`, { labels: L('x'), version: d.version - 1, reason: R }))).toMatchObject({ code: 'CONFLICT', details: { reason: 'VERSION_CONFLICT', currentVersion: d.version } });
    const next = { ...d.draft!, states: [...d.draft!.states, { code: 'RETIRED', labels: L('Retired'), category: 'CANCELLED', terminal: true }], transitions: [...d.draft!.transitions, { from: 'SUBMITTED', to: 'RETIRED', action: 'retire', reasonRequired: true }] };
    const d2 = workflowDetailSchema.parse((await api.patch(`${S}/workflows/asset_flow`, { definition: next, version: d.version, reason: R })).data);
    expect(d2).toMatchObject({ hasDraftChanges: true, version: d.version + 1 });
    const dry = workflowPublishResultSchema.parse((await api.post(`${S}/workflows/asset_flow/publish`, { version: d2.version, reason: R, dryRun: true })).data);
    expect(dry).toMatchObject({ fromVersion: 1, toVersion: 2, diff: { statesAdded: ['RETIRED'], statesRemoved: [], transitionsAdded: ['SUBMITTED/retire→RETIRED'] }, impact: { records: 1, byVersionState: [{ version: 1, state: 'DRAFT', records: 1 }] } });
    // deactivating the entity: its keys stay on roles but nobody holds them
    const e = entityDetailSchema.parse((await api.get(`${S}/entities/asset`)).data);
    await api.post(`${S}/entities/asset/deactivate`, { version: e.version, reason: R });
    expect(mockAuthzOf('ten_nova', admin).permissions).not.toContain('entity.asset.view');
    expect(mockRolesOf('ten_nova', admin).some((r) => mockRbacState().tenants.ten_nova.roles.find((x) => x.id === r.id)?.permissionKeys.includes('entity.asset.view'))).toBe(true);
    const e2 = entityDetailSchema.parse((await api.get(`${S}/entities/asset`)).data);
    await api.post(`${S}/entities/asset/activate`, { version: e2.version, reason: R });
    expect(mockAuthzOf('ten_nova', admin).permissions).toContain('entity.asset.view');
  });

  it('§11.13 visit workflow: evidence, state hooks and side effects save; approval rules and rejectTo are refused', async () => {
    const wf = workflowDetailSchema.parse((await api.get(`${S}/workflows/visit`)).data);
    const def = structuredClone(wf.draft ?? wf.published!);
    const ti = def.transitions.findIndex((x) => x.action === 'check_in');
    def.transitions[ti].evidence = { ...(def.transitions[ti].evidence ?? {}), photo: true, signature: true };
    def.transitions[ti].sideEffects = [{ type: 'notify', config: { to: 'OWNER', template: 'workflow.state_changed' } }];
    const si = def.states.findIndex((x) => x.code === 'COMPLETED');
    def.states[si].onEnter = [{ type: 'createTask', config: { title: 'Follow up', assignTo: 'MANAGER' } }];
    const saved = workflowDetailSchema.parse((await api.patch(`${S}/workflows/visit`, { definition: def, version: wf.version, reason: R })).data);
    expect(saved.draft?.states[si].onEnter?.[0].type).toBe('createTask');
    const bad = structuredClone(saved.draft!);
    bad.transitions[ti].rejectTo = 'PLANNED';
    expect(await fail(api.patch(`${S}/workflows/visit`, { definition: bad, version: saved.version, reason: R }))).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: [{ path: `definition.transitions.${ti}.rejectTo`, code: 'NOT_SUPPORTED_FOR_VISIT' }],
    });
  });
  it('custom fields of a core object: versioned PUT, checked schema, client read', async () => {
    caller = { tenantId: 'ten_nova', userId: admin };
    const list = z.array(customFieldsViewSchema).parse((await api.get('/admin/custom-fields')).data);
    expect(list.map((x) => [x.target, x.version, x.wired])).toEqual([['customer', 0, true], ['user', 0, true], ['visit', 0, false], ['task', 0, false], ['claim', 0, false], ['plan', 0, false]]);
    const schema = { schemaVersion: 1, fields: [{ key: 'gstin', type: 'text', regex: '[0-9A-Z]{15}' }] };
    expect(await fail(api.put('/admin/custom-fields/customer', { schema, version: 1, reason: R }))).toMatchObject({ code: 'CONFLICT', details: { reason: 'VERSION_CONFLICT', currentVersion: 0 } });
    expect(await fail(api.put('/admin/custom-fields/customer', { schema: { schemaVersion: 1, fields: [{ key: '1x', type: 'text' }] }, version: 0, reason: R }))).toMatchObject({ details: [{ path: 'schema.fields.0.key', code: 'INVALID_KEY' }] });
    const v1 = customFieldsViewSchema.parse((await api.put('/admin/custom-fields/customer', { schema, version: 0, reason: R })).data);
    expect(v1).toMatchObject({ target: 'customer', version: 1, wired: true });
    expect(customFieldsViewSchema.parse((await api.get('/custom-fields/customer')).data).schema.fields[0].key).toBe('gstin');
  });
});

/** Phase 10 §11.2: records sort (server order per sort + order; empty last; a cursor belongs to one sort). */
describe('records sort (Phase 10 §11.2)', () => {
  it('sorts by a number field, status and dates both ways; refuses other fields and foreign cursors', async () => {
    await defineAsset();
    grant(admin, ['entity.asset.view', 'entity.asset.create', 'entity.asset.update']);
    caller = { tenantId: 'ten_nova', userId: admin };
    for (const [tag, amount] of [['IT-0101', 300], ['IT-0102', 100], ['IT-0103', 200]] as const)
      await api.post('/entities/asset/records', { data: { assetTag: tag, name: `Item ${tag}`, category: 'IT', amount } });
    await api.post('/entities/asset/records', { data: { assetTag: 'IT-0104', name: 'Van', category: 'VEHICLE', registration: 'MH-15-1', amount: 900 } });
    const list = async (query: Record<string, string>) => (await api.get('/entities/asset/records', { query })).data as { data: Record<string, unknown> }[];
    const tags = (rows: { data: Record<string, unknown> }[]) => rows.map((r) => r.data.assetTag);
    expect(tags(await list({ sort: 'amount', order: 'asc' }))).toEqual(['IT-0102', 'IT-0103', 'IT-0101', 'IT-0104']);
    expect(tags(await list({ sort: 'amount', order: 'desc' }))).toEqual(['IT-0104', 'IT-0101', 'IT-0103', 'IT-0102']);
    // empty values last in both directions
    expect(tags(await list({ sort: 'registration', order: 'asc' }))[0]).toBe('IT-0104');
    expect(tags(await list({ sort: 'registration', order: 'desc' }))[0]).toBe('IT-0104');
    const created = ((await list({ sort: 'createdAt', order: 'asc' })) as unknown as { createdAt: string }[]).map((r) => r.createdAt);
    expect(created).toEqual([...created].sort());
    expect((await list({ sort: 'status' })).length).toBe(4);
    // pages: a cursor of one sort cannot be used with another
    const page = await api.get('/entities/asset/records', { query: { sort: 'amount', order: 'asc', limit: '2' } });
    const next = page.pagination?.nextCursor as string;
    expect(next.startsWith('s.')).toBe(true);
    expect(tags((await api.get('/entities/asset/records', { query: { sort: 'amount', order: 'asc', limit: '2', cursor: next } })).data as never)).toEqual(['IT-0101', 'IT-0104']);
    expect(await fail(api.get('/entities/asset/records', { query: { sort: 'amount', order: 'desc', cursor: next } }))).toMatchObject({ details: [{ path: 'cursor', code: 'INVALID' }] });
    expect(await fail(api.get('/entities/asset/records', { query: { cursor: next } }))).toMatchObject({ details: [{ path: 'cursor', code: 'INVALID' }] });
    expect(await fail(api.get('/entities/asset/records', { query: { sort: 'nope' } }))).toMatchObject({ details: [{ path: 'sort', code: 'NOT_SORTABLE' }] });
  });
  it('the studio stores mobileOffline only when true (Phase 10 §8.3)', async () => {
    await defineAsset();
    const e = entityDetailSchema.parse((await api.get(`${S}/entities/asset`)).data);
    expect(await fail(api.patch(`${S}/entities/asset`, { definition: { ...e.draft, mobileOffline: 'yes' }, version: e.version, reason: R }))).toMatchObject({ details: [{ path: 'definition.mobileOffline' }] });
    const on = entityDetailSchema.parse((await api.patch(`${S}/entities/asset`, { definition: { ...e.draft, mobileOffline: true }, version: e.version, reason: R })).data);
    expect(on.draft.mobileOffline).toBe(true);
    const off = entityDetailSchema.parse((await api.patch(`${S}/entities/asset`, { definition: { ...on.draft, mobileOffline: false }, version: on.version, reason: R })).data);
    expect(off.draft).not.toHaveProperty('mobileOffline');
  });
});

describe('EntityAccessNotice holders (Phase 10 §11.8 follow-up)', () => {
  it('counts only roles that still grant access and hold the entity view key', async () => {
    const { entityViewHolders } = await import('./EntityAccessNotice');
    const m = {
      roles: [
        { name: 'Sales manager', status: 'ACTIVE', permissionKeys: ['entity.asset.view'] },
        { name: 'Old role', status: 'INACTIVE', permissionKeys: ['entity.meter.view'] },
        { name: 'Creator', status: 'ACTIVE', permissionKeys: ['entity.meter.create'] },
      ],
    };
    expect(entityViewHolders(m, 'asset')).toEqual(['Sales manager']);
    expect(entityViewHolders(m, 'meter')).toEqual([]);
  });
});
